import { useEffect, useMemo, useState, type FormEvent } from "react";
import GoogleMapPicker from "./components/GoogleMapPicker";
import DateRangePicker, { type DateRangeValue } from "./components/DateRangePicker";
import {
  isPlaceholderLikeTitle as isPlaceholderTitle,
  MINIMUM_MATCH_SUGGESTION_SCORE,
  normalizeSearchText as normalizeMatchSearchText,
  scorePotentialMatch as scoreMatch,
  strongestOppositeMatch as findStrongestOppositeMatch,
  type ScoredMatch
} from "./lib/matching";
import {
  BackendSession,
  createBackendItem,
  deleteItemPhoto,
  getBackendSession,
  isSupabaseConfigured,
  listBackendItems,
  publicItemPhotoUrl,
  resolveBackendItem,
  signInWithPassword,
  signOutFromBackend,
  signUpWithPassword,
  uploadItemPhoto,
  createContactRequest,
  listContactRequests,
  listSavedReportIds,
  saveReportForUser,
  removeSavedReportForUser,
  respondToContactRequest,
  type BackendContactRequest
} from "./lib/supabase";
import {
  ArrowRight,
  ArrowUpRight,
  CarFront,
  PawPrint,
  Plane,
  Watch,
  BadgeCheck,
  Bookmark,
  BookOpen,
  Building2,
  Check,
  ChevronDown,
  Clock3,
  Compass,
  FileImage,
  Filter,
  Globe2,
  GraduationCap,
  Bus,
  CircleHelp,
  Laptop,
  LogOut,
  MapPin,
  Package,
  Plus,
  Search,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Tag,
  UploadCloud,
  Wallet,
  X,
} from "lucide-react";

type ItemType = "lost" | "found";

type Item = {
  id: string;
  item_type: ItemType;
  title: string;
  category: string;
  campus: string;
  country?: string;
  location: string;
  latitude?: number | null;
  longitude?: number | null;
  description: string;
  image_filename: string;
  image_url?: string;
  status: string;
  owner_id: string | null;
  occurred_at?: string;
  created_at: string;
};

type Match = ScoredMatch<Item>;

type CurrentUser = { id: string; email: string };

function fromBackendItem(row: import("./lib/supabase").BackendItem): Item {
  return {
    id: row.id,
    item_type: row.item_type,
    title: row.title,
    category: row.category,
    campus: row.campus,
    country: row.country,
    location: row.location,
    latitude: row.latitude,
    longitude: row.longitude,
    description: row.description,
    image_filename: row.image_path.split("/").pop() ?? "item-photo",
    image_url: publicItemPhotoUrl(row.image_path),
    status: row.status,
    owner_id: row.owner_id,
    occurred_at: row.occurred_at,
    created_at: row.created_at
  };
}

const categoryIcons: Record<string, typeof Package> = {
  electronics: Laptop,
  accessories: Wallet,
  documents: FileImage,
  books: BookOpen,
};

function iconForCategory(category: string) {
  const key = category.toLowerCase();
  const match = Object.entries(categoryIcons).find(([name]) => key.includes(name));
  return match?.[1] ?? Package;
}

async function compressImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();

    reader.onerror = () => {
      reject(new Error("Could not read the selected image."));
    };

    reader.onload = () => {
      const image = new Image();

      image.onerror = () => {
        reject(new Error("The selected image is invalid."));
      };

      image.onload = () => {
        const maxDimension = 900;

        const scale = Math.min(
          1,
          maxDimension / Math.max(image.width, image.height)
        );

        const canvas = document.createElement("canvas");

        canvas.width = Math.max(
          1,
          Math.round(image.width * scale)
        );

        canvas.height = Math.max(
          1,
          Math.round(image.height * scale)
        );

        const context = canvas.getContext("2d");

        if (!context) {
          reject(new Error("Image compression is unavailable."));
          return;
        }

        context.drawImage(
          image,
          0,
          0,
          canvas.width,
          canvas.height
        );

        resolve(canvas.toDataURL("image/jpeg", 0.66));
      };

      image.src = String(reader.result);
    };

    reader.readAsDataURL(file);
  });
}

function toLocalDateTimeInput(date = new Date()) {
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
}

function formatDate(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Recently";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(date);
}

function formatDateTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Recently";
  return new Intl.DateTimeFormat(undefined, {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit"
  }).format(date);
}

function normalizeSearchText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLocaleLowerCase()
    .trim();
}

function itemTimestamp(item: Item) {
  const timestamp = Date.parse(item.occurred_at ?? item.created_at);
  return Number.isFinite(timestamp) ? timestamp : 0;
}

function matchingWords(value: string) {
  const ignored = new Set(["the", "and", "for", "with", "near", "from", "was", "were", "this", "that", "have", "has", "its", "item", "found", "lost"]);
  return new Set(normalizeMatchSearchText(value).split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2 && !ignored.has(word)));
}

function distanceInKm(a: Item, b: Item) {
  if (a.latitude == null || a.longitude == null || b.latitude == null || b.longitude == null) return null;
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const latitudeDelta = radians(b.latitude - a.latitude);
  const longitudeDelta = radians(b.longitude - a.longitude);
  const arc = Math.sin(latitudeDelta / 2) ** 2
    + Math.cos(radians(a.latitude)) * Math.cos(radians(b.latitude)) * Math.sin(longitudeDelta / 2) ** 2;
  return 6371 * 2 * Math.atan2(Math.sqrt(arc), Math.sqrt(1 - arc));
}

function scorePotentialMatch(source: Item, candidate: Item): Match {
  const reasons: string[] = [];
  let score = 0;
  if (isPlaceholderLikeTitle(source.title) || isPlaceholderLikeTitle(candidate.title)) {
    return { ...candidate, matchScore: 0, matchReasons: ["A clear item name is needed before reports can be compared."] };
  }
  if (normalizeSearchText(candidate.category) === normalizeSearchText(source.category)) {
    score += 22;
    reasons.push("Same category");
  }
  // Common item names alone (for example, pen or phone) are not identifying details.
  const genericItemWords = new Set(["pen", "pencil", "phone", "wallet", "key", "keys", "card", "case", "bag", "book", "bottle", "umbrella", "charger", "earbuds", "headphones", "laptop", "tablet", "watch", "glasses", "id", "item", "black", "white", "red", "blue", "green", "yellow", "orange", "purple", "pink", "brown", "gray", "grey", "silver", "gold", "clear", "dark", "light"]);
  const sourceWords = new Set([...matchingWords(source.title + " " + source.description)].filter((word) => !genericItemWords.has(word)));
  const candidateWords = new Set([...matchingWords(candidate.title + " " + candidate.description)].filter((word) => !genericItemWords.has(word)));
  const sharedWords = [...candidateWords].filter((word) => sourceWords.has(word));
  if (sharedWords.length && sourceWords.size && candidateWords.size) {
    const overlap = sharedWords.length / (sourceWords.size + candidateWords.size - sharedWords.length);
    score += Math.round(overlap * 35);
    reasons.push(sharedWords.length === 1 ? "Shared detail: " + sharedWords[0] : sharedWords.length + " shared description details");
  } else {
    reasons.push("No distinctive item detail shared");
  }
  if (normalizeSearchText(candidate.campus) === normalizeSearchText(source.campus)) {
    score += 12;
    reasons.push("Same campus");
  }
  if (source.country && candidate.country && normalizeSearchText(source.country) === normalizeSearchText(candidate.country)) {
    score += 3;
    reasons.push("Same country");
  }
  const sourceLocationWords = matchingWords(source.location);
  const candidateLocationWords = matchingWords(candidate.location);
  const sharedLocationWords = [...candidateLocationWords].filter((word) => sourceLocationWords.has(word));
  const sameLocation = normalizeSearchText(source.location) === normalizeSearchText(candidate.location);
  if (source.location.trim() && candidate.location.trim() && (sameLocation || sharedLocationWords.length > 0)) {
    const locationOverlap = sameLocation ? 1 : sharedLocationWords.length / Math.max(sourceLocationWords.size, candidateLocationWords.size, 1);
    score += Math.round(locationOverlap * 8);
    reasons.push(sameLocation ? "Same reported location" : "Similar location details");
  }
  const distance = distanceInKm(source, candidate);
  if (distance != null) {
    if (distance <= 0.5) {
      score += 15;
      reasons.push("Within 500 m");
    } else if (distance <= 2) {
      score += 12;
      reasons.push("About " + (distance < 1 ? Math.round(distance * 1000) + " m" : distance.toFixed(1) + " km") + " away");
    } else if (distance <= 10) {
      score += 7;
      reasons.push("About " + Math.round(distance) + " km away");
    } else if (distance <= 25) {
      score += 3;
      reasons.push("Within " + Math.round(distance) + " km");
    }
  }
  const sourceTime = Date.parse(source.occurred_at ?? source.created_at);
  const candidateTime = Date.parse(candidate.occurred_at ?? candidate.created_at);
  if (Number.isFinite(sourceTime) && Number.isFinite(candidateTime)) {
    const daysApart = Math.abs(sourceTime - candidateTime) / 86400000;
    if (daysApart <= 1) {
      score += 5;
      reasons.push("Reported within a day");
    } else if (daysApart <= 3) {
      score += 4;
      reasons.push("Reported within 3 days");
    } else if (daysApart <= 7) {
      score += 3;
      reasons.push("Reported within a week");
    } else if (daysApart <= 30) {
      score += 1;
      reasons.push("Reported within a month");
    }
  }
  // Location and timing help narrow a search, but cannot make a generic name a strong match.
  const confidenceLimitedScore = sharedWords.length ? score : Math.min(score, 55);
  return { ...candidate, matchScore: Math.min(100, confidenceLimitedScore), matchReasons: reasons };
}

function isPlaceholderLikeTitle(title: string) {
  const normalized = normalizeSearchText(title).replace(/[^a-z0-9]/g, "");
  const commonPlaceholders = new Set(["test", "testitem", "testing", "asdf", "qwerty", "placeholder", "sampleitem"]);
  return commonPlaceholders.has(normalized) || (/^[a-z]{5,}$/.test(normalized) && !/[aeiouy]/.test(normalized));
}

function strongestOppositeMatch(item: Item, items: Item[]): Match | null {
  if (isPlaceholderLikeTitle(item.title)) return null;
  return items
    .filter((candidate) => candidate.id !== item.id && candidate.item_type !== item.item_type && !isPlaceholderLikeTitle(candidate.title))
    .map((candidate) => scorePotentialMatch(item, candidate))
    .filter((candidate) => candidate.matchScore >= 60)
    .sort((a, b) => b.matchScore - a.matchScore)[0] ?? null;
}

type DemoUser = CurrentUser;

const DEMO_ITEMS_KEY = "findit_demo_items";
const DEMO_USERS_KEY = "findit_demo_users";
const DEMO_SESSION_KEY = "findit_demo_session";

function createDemoItems(): Item[] {
  const now = Date.now();
  const samples: Array<Pick<Item, "item_type" | "title" | "category" | "campus" | "location" | "description" | "image_url">> = [
    { item_type: "found", title: "Black leather wallet", category: "Personal items", campus: "Gachon University", location: "Central Library, 1st floor", description: "Found near the study tables. Owner can identify the card holder inside.", image_url: "https://images.unsplash.com/photo-1627123424574-724758594e93?auto=format&fit=crop&w=900&q=85" },
    { item_type: "found", title: "Silver wireless earbuds case", category: "Electronics", campus: "Gachon University", location: "Engineering Building", description: "Small silver charging case handed in after class.", image_url: "https://images.unsplash.com/photo-1606220945770-b5b6c2c55bf1?auto=format&fit=crop&w=900&q=85" },
    { item_type: "lost", title: "Blue student umbrella", category: "Personal items", campus: "Gachon University", location: "Global Campus bus stop", description: "Foldable blue umbrella with a black wrist strap.", image_url: "https://images.unsplash.com/photo-1534274988757-a28bf1a57c17?auto=format&fit=crop&w=900&q=85" },
    { item_type: "found", title: "Student ID card holder", category: "Documents", campus: "Gachon University", location: "Student Union, ground floor", description: "Clear card holder found beside the cafeteria.", image_url: "https://images.unsplash.com/photo-1586281380349-632531db7ed4?auto=format&fit=crop&w=900&q=85" },
    { item_type: "lost", title: "Black laptop sleeve", category: "Electronics", campus: "Gachon University", location: "IT Building, room 204", description: "13-inch black laptop sleeve with a small fabric label.", image_url: "https://images.unsplash.com/photo-1496181133206-80ce9b88a853?auto=format&fit=crop&w=900&q=85" },
    { item_type: "found", title: "Silver key ring", category: "Keys", campus: "Gachon University", location: "Main Gate", description: "Two keys on a plain silver ring.", image_url: "https://images.unsplash.com/photo-1582139329536-e7284fece509?auto=format&fit=crop&w=900&q=85" }
  ];
  return samples.map((sample, index) => ({
    ...sample,
    id: `demo-${index + 1}`,
    image_filename: "",
    image_url: sample.image_url,
    status: "active",
    owner_id: null,
    created_at: new Date(now - index * 86400000).toISOString()
  }));
}

export default function App() {
  const [items, setItems] = useState<Item[]>([]);
  const [token, setToken] = useState(() => localStorage.getItem(DEMO_SESSION_KEY) ?? "");
  const [backendSession, setBackendSession] = useState<BackendSession | null>(null);
  const [currentUser, setCurrentUser] = useState<CurrentUser | null>(null);
  const [showAuth, setShowAuth] = useState(false);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [contactRequests, setContactRequests] = useState<BackendContactRequest[]>([]);
  const [showInbox, setShowInbox] = useState(false);
  const [contactItem, setContactItem] = useState<Item | null>(null);
  const [contactMessage, setContactMessage] = useState("");
  const [contactBusy, setContactBusy] = useState(false);
  const [form, setForm] = useState({ title: "", category: "Electronics", campus: "Gachon University", location: "", description: "", occurred_at: toLocalDateTimeInput() });
  const [authError, setAuthError] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [pendingReportType, setPendingReportType] = useState<ItemType | null>(null);
  const [filter, setFilter] = useState<"all" | ItemType>("found");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMoreReports, setHasMoreReports] = useState(false);
  const [error, setError] = useState("");
  const [showReport, setShowReport] = useState(false);
  const [reportType, setReportType] = useState<ItemType>("lost");
  const [submitting, setSubmitting] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [matchesFor, setMatchesFor] = useState<Item | null>(null);
  const [matches, setMatches] = useState<Match[]>([]);
  const [notice, setNotice] = useState("");
  const [country, setCountry] = useState(() => localStorage.getItem("findit_profile_country") || "South Korea");
  const [selectedLocation, setSelectedLocation] = useState<{address:string;latitude:number;longitude:number}|null>(null);
  const [authCountry, setAuthCountry] = useState("South Korea");
  useEffect(() => { localStorage.setItem("findit_profile_country", country); }, [country]);
  const [showResultsFilters, setShowResultsFilters] = useState(false);
  const [pickedRange, setPickedRange] = useState<DateRangeValue>({});
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest" | "relevance">("newest");
  const [savedItemIds, setSavedItemIds] = useState<string[]>([]);
  const [showSavedOnly, setShowSavedOnly] = useState(false);
  const savedStorageKey = `findit_saved_reports:${currentUser?.id ?? "guest"}`;
  useEffect(() => {
    try {
      const stored: unknown = JSON.parse(localStorage.getItem(savedStorageKey) ?? "[]");
      setSavedItemIds(Array.isArray(stored) ? stored.filter((value): value is string => typeof value === "string") : []);
    } catch {
      setSavedItemIds([]);
    }
  }, [savedStorageKey]);

  async function toggleSavedItem(itemId: string) {
    const wasSaved = savedItemIds.includes(itemId);
    const next = wasSaved ? savedItemIds.filter((id) => id !== itemId) : [...savedItemIds, itemId];
    setSavedItemIds(next);
    try { localStorage.setItem(savedStorageKey, JSON.stringify(next)); } catch { /* Keep the current page state even if storage is full. */ }
    if (!isSupabaseConfigured || !backendSession || !currentUser) return;
    try {
      if (wasSaved) await removeSavedReportForUser(currentUser.id, itemId, backendSession.access_token);
      else await saveReportForUser(currentUser.id, itemId, backendSession.access_token);
    } catch {
      setNotice("Saved on this browser. Cloud sync is temporarily unavailable.");
    }
  }

  async function loadItems(append = false) {
    if (append) setLoadingMore(true);
    else setLoading(true);
    setError("");
    try {
      if (isSupabaseConfigured) {
        const rows = await listBackendItems(append ? items.length : 0, 100);
        const hasMore = rows.length > 100;
        const page = rows.slice(0, 100).map(fromBackendItem);
        setHasMoreReports(hasMore);
        setItems((current) => {
          if (!append) return page;
          const byId = new Map(current.map((item) => [item.id, item]));
          for (const item of page) byId.set(item.id, item);
          return [...byId.values()];
        });
      } else {
        const stored = localStorage.getItem(DEMO_ITEMS_KEY);
        if (stored) {
          const parsed: unknown = JSON.parse(stored);
          if (!Array.isArray(parsed)) throw new Error("Saved reports have an unsupported format.");
          setItems(parsed as Item[]);
        } else {
          const samples = createDemoItems();
          localStorage.setItem(DEMO_ITEMS_KEY, JSON.stringify(samples));
          setItems(samples);
        }
        setHasMoreReports(false);
      }
    } catch (err) {
      if (isSupabaseConfigured) {
        if (!append) setItems([]);
        setHasMoreReports(false);
        setError(err instanceof Error ? err.message : "Could not load shared reports.");
      } else {
        setItems(createDemoItems());
        setError("Saved browser data could not be read. Showing sample reports instead.");
      }
    } finally {
      setLoading(false);
      setLoadingMore(false);
    }
  }

  useEffect(() => {
    let active = true;
    const initialize = async () => {
      if (isSupabaseConfigured) {
        let restored: BackendSession | null = null;
        try {
          restored = await getBackendSession();
        } catch (err) {
          setError(err instanceof Error ? err.message : "Could not restore your Supabase session.");
        }
        if (!active) return;
        setBackendSession(restored);
        setToken(restored?.access_token ?? "");
        setCurrentUser(restored ? { id: restored.user.id, email: restored.user.email ?? "" } : null);
        if (restored?.user.user_metadata?.country) setCountry(restored.user.user_metadata.country);
        await loadItems();
        return;
      }

      loadItems();
      try {
        const sessionId = localStorage.getItem(DEMO_SESSION_KEY);
        const storedUsers: unknown = JSON.parse(localStorage.getItem(DEMO_USERS_KEY) ?? "[]");
        const users = Array.isArray(storedUsers) ? storedUsers as DemoUser[] : [];
        const user = users.find((entry) => entry.id === sessionId);
        if (user) setCurrentUser({ id: user.id, email: user.email });
        else {
          localStorage.removeItem(DEMO_SESSION_KEY);
          setToken("");
        }
      } catch {
        localStorage.removeItem(DEMO_SESSION_KEY);
        setToken("");
        setCurrentUser(null);
      }
    };
    void initialize();

    const handleStorage = (event: StorageEvent) => {
      if (event.key === DEMO_ITEMS_KEY && !isSupabaseConfigured) void loadItems();
      if (event.key === "findit_supabase_session" && isSupabaseConfigured) {
        void getBackendSession().then((restored) => {
          setBackendSession(restored);
          setToken(restored?.access_token ?? "");
          setCurrentUser(restored ? { id: restored.user.id, email: restored.user.email ?? "" } : null);
          if (restored?.user.user_metadata?.country) setCountry(restored.user.user_metadata.country);
        });
      }
      if (event.key === DEMO_SESSION_KEY && !isSupabaseConfigured) {
        const sessionId = event.newValue;
        try {
          const users: DemoUser[] = JSON.parse(localStorage.getItem(DEMO_USERS_KEY) ?? "[]");
          const user = users.find((entry) => entry.id === sessionId);
          setCurrentUser(user ? { id: user.id, email: user.email } : null);
          setToken(sessionId ?? "");
        } catch {
          setCurrentUser(null);
          setToken("");
        }
      }
    };
    window.addEventListener("storage", handleStorage);
    return () => {
      active = false;
      window.removeEventListener("storage", handleStorage);
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      if (!isSupabaseConfigured || !backendSession || !currentUser) {
        setContactRequests([]);
        return;
      }
      try {
        const rows = await listContactRequests(currentUser.id, backendSession.access_token);
        if (!cancelled) setContactRequests(rows);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : "Could not load your inbox.");
      }
    };
    void refresh();
    const interval = window.setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, 45000);
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [backendSession, currentUser?.id]);

  useEffect(() => {
    if (!selectedFile) {
      setPreviewUrl("");
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setPreviewUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedFile]);

  
const activeItems = useMemo(
  () => items.filter((item) => item.status === "active" && !isPlaceholderTitle(item.title)),
  [items]
);
const categories = useMemo(
  () => [...new Set(activeItems.map((item) => item.category.trim()).filter(Boolean))].sort((a, b) => a.localeCompare(b)),
  [activeItems]
);

useEffect(() => {
  if (!isSupabaseConfigured || !backendSession || !currentUser || loading || error) return;
  let cancelled = false;
  const syncSavedReports = async () => {
    try {
      const [remoteIds, rawLocal] = await Promise.all([
        listSavedReportIds(currentUser.id, backendSession.access_token),
        Promise.resolve(localStorage.getItem(savedStorageKey))
      ]);
      const parsed: unknown = JSON.parse(rawLocal ?? "[]");
      const localIds = Array.isArray(parsed)
        ? parsed.filter((value): value is string => typeof value === "string" && activeItems.some((item) => item.id === value))
        : [];
      const mergedIds = [...new Set([...remoteIds, ...localIds])];
      if (cancelled) return;
      setSavedItemIds(mergedIds);
      localStorage.setItem(savedStorageKey, JSON.stringify(mergedIds));
      const remoteSet = new Set(remoteIds);
      await Promise.all(localIds.filter((id) => !remoteSet.has(id)).map((id) =>
        saveReportForUser(currentUser.id, id, backendSession.access_token)
      ));
    } catch {
      if (!cancelled) setNotice("Cloud saves are temporarily unavailable; this browser's saved reports are still available.");
    }
  };
  void syncSavedReports();
  return () => { cancelled = true; };
}, [backendSession?.access_token, currentUser?.id, savedStorageKey, activeItems, loading, error]);

const filteredItems = useMemo(() => {
  const term = normalizeSearchText(search);

  const matching = activeItems.filter((item) => {
    const typeMatches =
      filter === "all" || item.item_type === filter;
    const categoryMatches = categoryFilter === "all" || normalizeSearchText(item.category) === normalizeSearchText(categoryFilter);
    const savedMatches = !showSavedOnly || savedItemIds.includes(item.id);

    const countryMatches =
      country === "All countries" ||
      normalizeSearchText(item.country ?? "South Korea") === normalizeSearchText(country);

    const itemTime = Date.parse(item.occurred_at ?? item.created_at);
    const itemDate = Number.isFinite(itemTime) ? new Date(itemTime) : null;
    const dateMatches =
      (!pickedRange.from || (!!itemDate && itemDate >= new Date(pickedRange.from.getFullYear(), pickedRange.from.getMonth(), pickedRange.from.getDate()))) &&
      (!pickedRange.to || (!!itemDate && itemDate < new Date(pickedRange.to.getFullYear(), pickedRange.to.getMonth(), pickedRange.to.getDate() + 1)));

    const textMatches =
      !term ||
      [
        item.title,
        item.category,
        item.campus,
        item.country ?? "",
        item.location,
        item.description
      ].some((value) =>
        normalizeSearchText(value).includes(term)
      );

    return (
      typeMatches &&
      categoryMatches &&
      savedMatches &&
      countryMatches &&
      dateMatches &&
      textMatches
    );
  });

  const relevance = (item: Item) => {
    if (!term) return 0;
    const title = normalizeSearchText(item.title);
    const location = normalizeSearchText(item.location);
    const category = normalizeSearchText(item.category);
    if (title === term) return 5;
    if (title.startsWith(term)) return 4;
    if (title.includes(term)) return 3;
    if (category.includes(term)) return 2;
    if (location.includes(term) || normalizeSearchText(item.campus).includes(term)) return 1;
    if (normalizeSearchText(item.description).includes(term)) return 0.5;
    return 0;
  };

  return [...matching].sort((a, b) => {
    if (sortOrder === "relevance" && term) {
      const relevanceDifference = relevance(b) - relevance(a);
      if (relevanceDifference) return relevanceDifference;
    }
    const timeDifference = itemTimestamp(b) - itemTimestamp(a);
    return sortOrder === "oldest" ? -timeDifference : timeDifference;
  });
}, [activeItems, filter, categoryFilter, country, search, pickedRange, sortOrder, showSavedOnly, savedItemIds]);

function resetReportFilters() {
  setFilter("found");
  setCategoryFilter("all");
  setCountry("South Korea");
  setSearch("");
  setPickedRange({});
  setSortOrder("newest");
  setShowSavedOnly(false);
}

const lostCount = activeItems.filter(
  (item) => item.item_type === "lost"
).length;

const foundCount = activeItems.filter(
  (item) => item.item_type === "found"
).length;


  function updateForm(field: keyof typeof form, value: string) {
    setForm((current) => ({ ...current, [field]: value }));
  }

  function startReport(type: ItemType) {
    setReportType(type);
    setForm({
      title: "",
      category: "Electronics",
      campus: "Gachon University",
      location: "",
      description: "",
      occurred_at: toLocalDateTimeInput(),
    });
    setSelectedFile(null);
    setSelectedLocation(null);
    setShowReport(true);
  }

  function openReport(type: ItemType) {
    if (!currentUser) {
      setPendingReportType(type);
      setAuthError("");
      setAuthMode("login");
      setShowAuth(true);
      return;
    }
    startReport(type);
  }

  
async function submitAuth(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  setAuthBusy(true);
  setAuthError("");

  try {
    const email = authEmail.trim().toLowerCase();
    if (!email) throw new Error("Please enter your email.");
    const chosenCountry = authMode === "register" ? authCountry : (localStorage.getItem(`findit_profile_country:${email}`) || country);
    setCountry(chosenCountry);
    localStorage.setItem("findit_profile_country", chosenCountry);
    localStorage.setItem(`findit_profile_country:${email}`, chosenCountry);

    if (isSupabaseConfigured) {
      if (authPassword.length < 8) throw new Error("Use a password with at least 8 characters.");
      if (authMode === "register") {
        const session = await signUpWithPassword(email, authPassword, authCountry);
        if (!session) {
          setShowAuth(false);
          setAuthPassword("");
          setAuthEmail("");
          setNotice("Account created. Check your email to confirm the address, then sign in.");
          return;
        }
        setBackendSession(session);
        setToken(session.access_token);
        setCurrentUser({ id: session.user.id, email: session.user.email ?? email });
        setNotice("Your account is ready. Your reports will be shared with the community.");
      } else {
        const session = await signInWithPassword(email, authPassword);
        setBackendSession(session);
        setToken(session.access_token);
        setCurrentUser({ id: session.user.id, email: session.user.email ?? email });
        const savedCountry = session.user.user_metadata?.country || localStorage.getItem("findit_profile_country:" + email) || country;
        setCountry(savedCountry);
        localStorage.setItem("findit_profile_country:" + email, savedCountry);
        setNotice("You are signed in to FindIt AI.");
      }
    } else {
      const users: DemoUser[] = JSON.parse(localStorage.getItem(DEMO_USERS_KEY) ?? "[]");
      let user = users.find((entry) => entry.email.toLowerCase() === email);
      if (authMode === "register") {
        if (user) throw new Error("A demo profile with this email already exists.");
        user = { id: crypto.randomUUID(), email };
        users.push(user);
      } else if (!user) {
        throw new Error("No local profile exists. Create a demo profile first.");
      }
      localStorage.setItem(DEMO_USERS_KEY, JSON.stringify(users));
      localStorage.setItem(DEMO_SESSION_KEY, user.id);
      setToken(user.id);
      setCurrentUser({ id: user.id, email: user.email });
      setNotice(authMode === "register"
        ? "Local demo profile created. Connect Supabase to enable shared accounts and reports."
        : "Your local demo profile has been restored.");
    }

    setShowAuth(false);
    setAuthMode("login");
    setAuthPassword("");
    if (pendingReportType) {
      startReport(pendingReportType);
      setPendingReportType(null);
    }
  } catch (err) {
    setAuthError(err instanceof Error ? err.message : "Could not access your account.");
  } finally {
    setAuthBusy(false);
  }
}

  async function signOut() {
    try {
      if (isSupabaseConfigured) {
        await signOutFromBackend();
        setBackendSession(null);
      } else {
        localStorage.removeItem(DEMO_SESSION_KEY);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "The server could not revoke the session; this browser has still been signed out.");
      if (isSupabaseConfigured) localStorage.removeItem("findit_supabase_session");
    } finally {
      setToken("");
      setCurrentUser(null);
      setBackendSession(null);
      setNotice("You have signed out.");
    }
  }

  
async function submitReport(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  if (isPlaceholderTitle(form.title)) {
    setError("Please enter a clear item name, rather than a test or placeholder word.");
    return;
  }
  if (!selectedFile) {
    setError("Please choose a photo of the item.");
    return;
  }
  if (!selectedLocation) {
    setError("Please choose a location on the map. Click the map or search for an address.");
    return;
  }
  if (!currentUser) {
    setError("Sign in before submitting a report.");
    return;
  }

  setSubmitting(true);
  setError("");
  let uploadedPath: string | null = null;

  try {
    const compressedImage = await compressImage(selectedFile);
    const nextCountry = country === "All countries" ? "South Korea" : country;

    if (isSupabaseConfigured) {
      if (!backendSession) throw new Error("Your session expired. Please sign in again.");
      const imageBlob = await fetch(compressedImage).then((response) => response.blob());
      uploadedPath = await uploadItemPhoto(imageBlob, currentUser.id, selectedFile.name, backendSession.access_token);
      const saved = await createBackendItem({
        item_type: reportType,
        title: form.title.trim(),
        category: form.category,
        campus: form.campus.trim(),
        country: nextCountry,
        location: selectedLocation.address,
        latitude: selectedLocation.latitude,
        longitude: selectedLocation.longitude,
        description: form.description.trim(),
        image_path: uploadedPath,
        owner_id: currentUser.id,
        occurred_at: new Date(form.occurred_at).toISOString()
      }, backendSession.access_token);
      setItems((current) => [fromBackendItem(saved), ...current]);
      setNotice("Your report is now published to the shared FindIt AI community.");
    } else {
      const nextItem: Item = {
        id: crypto.randomUUID(),
        item_type: reportType,
        title: form.title.trim(),
        category: form.category,
        campus: form.campus.trim(),
        country: nextCountry,
        location: selectedLocation.address,
        latitude: selectedLocation.latitude,
        longitude: selectedLocation.longitude,
        description: form.description.trim(),
        image_filename: selectedFile.name,
        image_url: compressedImage,
        status: "active",
        owner_id: currentUser.id,
        occurred_at: new Date(form.occurred_at).toISOString(),
        created_at: new Date().toISOString()
      };
      const nextItems = [nextItem, ...items];
      localStorage.setItem(DEMO_ITEMS_KEY, JSON.stringify(nextItems));
      setItems(nextItems);
      setNotice("Demo report saved in this browser. Add Supabase settings to publish it for everyone.");
    }

    setShowReport(false);
    setSelectedFile(null);
    setSelectedLocation(null);
    setForm({ title: "", category: "Electronics", campus: "Gachon University", location: "", description: "", occurred_at: toLocalDateTimeInput() });
    void loadItems();
  } catch (err) {
    if (uploadedPath && backendSession) {
      try { await deleteItemPhoto(uploadedPath, backendSession.access_token); } catch { /* The orphan can be removed from Supabase Storage later. */ }
    }
    setError(err instanceof Error ? err.message : "Could not save your report.");
  } finally {
    setSubmitting(false);
  }
}

  function showMatches(item: Item) {
    const oppositeType: ItemType = item.item_type === "lost" ? "found" : "lost";
    const ranked: Match[] = activeItems
      .filter((candidate) => candidate.id !== item.id && candidate.item_type === oppositeType)
      .map((candidate) => scoreMatch(item, candidate))
      .filter((candidate) => candidate.matchScore >= MINIMUM_MATCH_SUGGESTION_SCORE)
      .sort((a, b) => b.matchScore - a.matchScore)
      .slice(0, 5);
    setMatches(ranked);
    setMatchesFor(item);
  }

  function openContact(item: Item) {
    if (!isSupabaseConfigured || !backendSession || !currentUser) {
      setNotice("Secure contact requests need a signed-in account in cloud mode.");
      if (!currentUser) {
        setAuthError("");
        setAuthMode("login");
        setShowAuth(true);
      }
      return;
    }
    if (item.owner_id === currentUser.id) {
      setNotice("This is your own report.");
      return;
    }
    setContactItem(item);
    setContactMessage(`Hello, I may have information about your ${item.title.toLowerCase()} report. Could we verify a few details?`);
  }

  async function sendContactRequest(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!contactItem || !currentUser || !backendSession) return;
    setContactBusy(true);
    setError("");
    try {
      await createContactRequest(
        contactItem.id,
        contactItem.owner_id ?? "",
        currentUser.id,
        contactMessage.trim(),
        backendSession.access_token
      );
      setContactItem(null);
      setContactMessage("");
      setNotice("Your private contact request was sent to the report owner.");
      const rows = await listContactRequests(currentUser.id, backendSession.access_token);
      setContactRequests(rows);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send your contact request.");
    } finally {
      setContactBusy(false);
    }
  }

  async function updateContactRequest(request: BackendContactRequest, status: "accepted" | "declined") {
    if (!currentUser || !backendSession) return;
    const reply = status === "accepted"
      ? "Your request was accepted. Please reply with a safe way to arrange a handover."
      : "Thank you for reaching out. I cannot verify this match at the moment.";
    setContactBusy(true);
    try {
      await respondToContactRequest(request.id, currentUser.id, status, reply, backendSession.access_token);
      const rows = await listContactRequests(currentUser.id, backendSession.access_token);
      setContactRequests(rows);
      setNotice(status === "accepted" ? "Contact request accepted." : "Contact request declined.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update this request.");
    } finally {
      setContactBusy(false);
    }
  }

  async function resolveItem(item: Item) {
    if (item.owner_id !== currentUser?.id) return;
    try {
      if (isSupabaseConfigured) {
        if (!backendSession) throw new Error("Please sign in again.");
        await resolveBackendItem(item.id, currentUser.id, backendSession.access_token);
        setItems((current) => current.filter((entry) => entry.id !== item.id));
      } else {
        const nextItems = items.map((entry) => entry.id === item.id ? { ...entry, status: "resolved" } : entry);
        localStorage.setItem(DEMO_ITEMS_KEY, JSON.stringify(nextItems));
        setItems(nextItems);
      }
      setNotice("Your report was marked as resolved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not resolve this report.");
    }
  }

  return (
    <div className="app-shell">
      <header className="topbar is-visible">
        <a className="brand" href="#discover" aria-label="FindIt AI home">
          <span className="brand-mark"><MapPin size={22} fill="currentColor" strokeWidth={2.5} /></span>
          <span className="brand-word">FindIt <span className="brand-ai">AI</span></span>
        </a>
        <nav className="top-nav" aria-label="Main navigation">
          <a className="nav-active" href="#discover">Search items</a>
          <a href="#how-it-works">How it works</a>
          <a href="#organizations">For organizations</a>
        </nav>
        <div className="topbar-right">
          <button className="country-nav" type="button" aria-label={`Country: ${country}. Change country`} title="Change country for your search" onClick={() => { const selector = document.getElementById("country-select"); selector?.scrollIntoView({ behavior: "smooth", block: "center" }); selector?.focus(); }}><Globe2 size={17} /> <span>{country === "All countries" ? "Everywhere" : country}</span> <ChevronDown size={14} /></button>
          <button className="help-nav" type="button" onClick={() => document.getElementById("faq-title")?.scrollIntoView({ behavior: "smooth" })}><CircleHelp size={18} /> Help</button>
          {isSupabaseConfigured && currentUser && <button className="button button-outline button-small" type="button" onClick={() => setShowInbox(true)}>Inbox {contactRequests.filter((request) => request.owner_id === currentUser.id && request.status === "pending").length > 0 ? `(${contactRequests.filter((request) => request.owner_id === currentUser.id && request.status === "pending").length})` : ""}</button>}
          {currentUser ? (
            <div className="account-actions">
              <span className="account-email">{currentUser.email}</span>
              <button className="icon-button signout-button" onClick={signOut} aria-label="Sign out" title="Sign out"><LogOut size={16} /></button>
            </div>
          ) : (
            <button className="button button-outline button-small" onClick={() => { setAuthError(""); setAuthMode("login"); setShowAuth(true); }}>Sign in</button>
          )}
          <button className="button button-dark button-small" onClick={() => openReport("lost")}>
            <Plus size={16} /> Report an item
          </button>
        </div>
      </header>

      <main>
        <section className="hero" id="discover">
          <div className="hero-copy">
            <div className="eyebrow"><Sparkles size={14} /> SMART CAMPUS LOST & FOUND</div>
            <h1>Lost something?<br /><span>Let’s bring it back.</span></h1>
            <p className="hero-description">
              {isSupabaseConfigured
                ? "Search shared community reports, compare possible matches and contact report owners privately."
                : "Search sample reports and compare possible matches in this interactive browser demo."}
            </p>
            <div className="hero-search">
              <label className="hero-country"><Globe2 size={18} /><select id="country-select" value={country} onChange={(event) => setCountry(event.target.value)} aria-label="Choose country"><option value="South Korea">🇰🇷  South Korea</option><option value="United States">🇺🇸  United States</option><option value="United Kingdom">🇬🇧  United Kingdom</option><option value="Uzbekistan">🇺🇿  Uzbekistan</option><option value="Japan">🇯🇵  Japan</option><option value="Canada">🇨🇦  Canada</option><option value="Australia">🇦🇺  Australia</option><option value="Germany">🇩🇪  Germany</option><option value="France">🇫🇷  France</option><option value="Italy">🇮🇹  Italy</option><option value="Spain">🇪🇸  Spain</option><option value="Netherlands">🇳🇱  Netherlands</option><option value="Switzerland">🇨🇭  Switzerland</option><option value="Sweden">🇸🇪  Sweden</option><option value="Norway">🇳🇴  Norway</option><option value="Singapore">🇸🇬  Singapore</option><option value="Malaysia">🇲🇾  Malaysia</option><option value="Türkiye">🇹🇷  Türkiye</option><option value="United Arab Emirates">🇦🇪  United Arab Emirates</option><option value="India">🇮🇳  India</option><option value="China">🇨🇳  China</option><option value="Brazil">🇧🇷  Brazil</option><option value="Mexico">🇲🇽  Mexico</option><option value="New Zealand">🇳🇿  New Zealand</option><option value="All countries">🌐  All countries</option></select><ChevronDown size={14} /></label>
              <label className="hero-query"><Search size={19} />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") { setFilter("found"); setShowResultsFilters(true); document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" }); } }}
                placeholder="What have you lost? Try wallet, keys, phone..."
                aria-label="Search lost and found items"
              /></label>
              <button className="hero-search-submit" type="button" aria-label="Search" onClick={() => { setFilter("found"); setShowResultsFilters(true); document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" }); }}><Search size={21} /></button>
            </div>
            <div className="hero-actions hero-search-prompt">
              <span><Search size={15} /> Search found-item reports first</span>
              <button className="button button-primary" type="button" onClick={() => { setFilter("found"); setShowResultsFilters(true); document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" }); }}>
                Browse recent finds <ArrowUpRight size={17} />
              </button>
            </div>
            <div className="hero-quick-links">
              <span>Pick a clue to explore</span>
              {["Wallet", "Phone", "Keys", "Student ID"].map((term) => (
                <button key={term} onClick={() => { setSearch(term); setFilter("found"); setShowResultsFilters(true); document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" }); }}>{term}</button>
              ))}
            </div>
            <div className="trust-line"><ShieldCheck size={16} /> {isSupabaseConfigured ? "Shared community reports are enabled." : "Demo reports stay in this browser. Cloud sharing is not configured yet."}</div>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="hero-match-grid" />
            <div className="hero-visual-label"><span className="live-dot" /> HOW A MATCH STARTS</div>
            <article className="hero-item-card hero-item-lost">
              <span className="hero-card-icon"><Wallet size={20} /></span>
              <span className="hero-card-label">LOST REPORT</span>
              <strong>Black leather wallet</strong>
              <small><MapPin size={13} /> Campus library · 2:14 PM</small>
            </article>
            <div className="hero-match-connector"><span><Sparkles size={16} /> MATCH SIGNAL</span><strong>84 <small>/ 100</small></strong><i /></div>
            <article className="hero-item-card hero-item-found">
              <span className="hero-card-icon"><BadgeCheck size={20} /></span>
              <span className="hero-card-label">FOUND REPORT</span>
              <strong>Dark wallet</strong>
              <small><MapPin size={13} /> Main library · 2:32 PM</small>
            </article>
            <div className="hero-visual-footnote"><ShieldCheck size={15} /> A useful lead. Always verify details.</div>
          </div>
        </section>

        <section className="partners-section" aria-label="FindIt AI partner organizations">
          <h2 className="partner-intro">Designed for campus and community organizations</h2>
          <p className="partners-subtitle">Potential places where a shared lost-and-found service could connect people</p>
          <div className="partners-marquee">
            <div className="partners-track">
              <div className="partners-group">
                <span className="partner-logo partner-gachon"><span className="partner-symbol">C</span> CAMPUS COMMUNITIES</span>
                <span className="partner-logo"><Building2 size={24}/> CAMPUS LIFE</span>
                <span className="partner-logo"><GraduationCap size={25}/> STUDENT SERVICES</span>
                <span className="partner-logo"><BookOpen size={24}/> UNIVERSITY LIBRARY</span>
                <span className="partner-logo"><Bus size={25}/> CAMPUS TRANSIT</span>
                <span className="partner-logo"><ShieldCheck size={24}/> CAMPUS SECURITY</span>
              </div>
              <div className="partners-group" aria-hidden="true">
                <span className="partner-logo partner-gachon"><span className="partner-symbol">C</span> CAMPUS COMMUNITIES</span>
                <span className="partner-logo"><Building2 size={24}/> CAMPUS LIFE</span>
                <span className="partner-logo"><GraduationCap size={25}/> STUDENT SERVICES</span>
                <span className="partner-logo"><BookOpen size={24}/> UNIVERSITY LIBRARY</span>
                <span className="partner-logo"><Bus size={25}/> CAMPUS TRANSIT</span>
                <span className="partner-logo"><ShieldCheck size={24}/> CAMPUS SECURITY</span>
              </div>
            </div>
          </div>
        </section>

        <section className="proof-band" aria-label="FindIt AI product value">
          <div className="proof-copy">
            <div className="eyebrow">A CLEARER WAY TO SEARCH</div>
            <h2>Small things. Big relief.</h2>
            <p>Browse reports and compare details to find possible leads in your community.</p>
          </div>
          <div className="proof-points review-quote">
            <strong>Search first. Compare carefully. Arrange a safe handover.</strong>
            <span>FindIt AI product principles</span>
          </div>
        </section>

        <section className="stats-row" aria-label="Community report statistics">
          <div className="stat-block"><span className="stat-icon stat-purple"><Package size={18} /></span><div><strong>{activeItems.length}</strong><span>Active reports</span></div></div>
          <div className="stat-block"><span className="stat-icon stat-orange"><Search size={18} /></span><div><strong>{lostCount}</strong><span>Items lost</span></div></div>
          <div className="stat-block"><span className="stat-icon stat-green"><Check size={18} /></span><div><strong>{foundCount}</strong><span>Items found</span></div></div>
        </section>

        <section className="list-section" id="community-board">
          {showResultsFilters && (
            <div className="results-searchbar" aria-label="Search result filters">
              <label className="results-country"><Globe2 size={17} /><select value={country} onChange={(event) => setCountry(event.target.value)} aria-label="Filter by country">
                <option>South Korea</option><option>United States</option><option>United Kingdom</option><option>Uzbekistan</option><option>Japan</option><option>Canada</option><option>Australia</option><option>Germany</option><option>France</option><option>Italy</option><option>Spain</option><option>Netherlands</option><option>Switzerland</option><option>Sweden</option><option>Norway</option><option>Singapore</option><option>Malaysia</option><option>Türkiye</option><option>United Arab Emirates</option><option>India</option><option>China</option><option>Brazil</option><option>Mexico</option><option>New Zealand</option><option>All countries</option>
              </select><ChevronDown size={14} /></label>
              <label className="results-location"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Key in Seoul" aria-label="Search by item or location" /></label>
              <div className="results-date"><DateRangePicker value={pickedRange} onChange={setPickedRange} /></div>
              <button className="results-search-button" type="button" onClick={() => document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" })} aria-label="Apply search"><Search size={19} /></button>
            </div>
          )}
          <div className="section-heading">
            <div>
              <div className="eyebrow">SEARCH COMMUNITY REPORTS</div>
              <h2>{filter === "lost" ? "Lost items people are searching for" : filter === "all" ? "Recent lost and found reports" : "Found items you may be looking for"}</h2>
              <p>{isSupabaseConfigured ? "Browse shared campus reports and compare possible matches. Suggestions use report text and categories." : "Search sample and locally saved reports. Suggestions use report text and categories, not a live AI service."}</p>
            </div>
            
          </div>

          <div className="toolbar">
            <div className="filter-tabs" role="tablist" aria-label="Filter reports">
              {(["all", "lost", "found"] as const).map((value) => (
                <button
                  key={value}
                  className={filter === value ? "filter-tab selected" : "filter-tab"}
                  onClick={() => setFilter(value)}
                  role="tab"
                  aria-selected={filter === value}
                >
                  {value === "all" ? "All reports" : value === "lost" ? "Lost items" : "Found items"}
                </button>
              ))}
            </div>
            <label className="search-box">
              <Search size={17} />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search items, places..." />
              <span className="search-shortcut"><Filter size={13} /></span>
            </label>
            <label className="category-control">Category
              <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} aria-label="Filter by category">
                <option value="all">All categories</option>
                {categories.map((category) => <option key={category} value={category}>{category}</option>)}
              </select>
            </label>
            <button className="refresh-reports-button" type="button" onClick={() => void loadItems()} disabled={loading} aria-label="Refresh reports">
              <RefreshCw size={15} className={loading ? "refresh-icon spinning" : "refresh-icon"} />
              <span>{loading ? "Refreshing" : "Refresh"}</span>
            </button>
          </div>

          <div className="results-summary" aria-live="polite">
            <span>{loading ? "Loading reports…" : `Showing ${filteredItems.length} matching reports from ${activeItems.length} loaded${hasMoreReports ? " · more reports available" : ""}`}</span>
            <div className="results-summary-actions">
              <button
                className={showSavedOnly ? "saved-filter-button active" : "saved-filter-button"}
                type="button"
                aria-pressed={showSavedOnly}
                onClick={() => setShowSavedOnly((current) => !current)}
              ><Bookmark size={15} /> Saved reports <span>{savedItemIds.length}</span></button>
              <label className="sort-control">Sort by
                <select value={sortOrder} onChange={(event) => setSortOrder(event.target.value as "newest" | "oldest" | "relevance")} aria-label="Sort reports">
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                  <option value="relevance" disabled={!search.trim()}>Best match</option>
                </select>
              </label>
              {(search || filter !== "found" || categoryFilter !== "all" || country !== "South Korea" || pickedRange.from || pickedRange.to || showSavedOnly) && (
                <button className="clear-filters-button" type="button" onClick={resetReportFilters}>Reset filters</button>
              )}
            </div>
          </div>

          {error && <div className="alert alert-error" role="alert"><span>{error}</span><div className="alert-actions"><button type="button" onClick={() => void loadItems()} disabled={loading}>Try again</button><button type="button" onClick={() => setError("")} aria-label="Dismiss error"><X size={16} /></button></div></div>}
          {notice && <div className="alert alert-success" role="status">{notice}<button onClick={() => setNotice("")} aria-label="Dismiss message"><X size={16} /></button></div>}

          {loading ? (
            <div className="empty-state"><div className="loader" /><strong>Loading campus reports...</strong></div>
          ) : filteredItems.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon"><Compass size={26} /></span>
              <strong>{items.length === 0 ? "Your campus board is ready." : "No reports found."}</strong>
              <p>{items.length === 0 ? "Be the first to post a lost or found item." : "Try another search or filter."}</p>
              {items.length > 0 && <button className="empty-reset-button" type="button" onClick={resetReportFilters}>Clear search and filters</button>}
              
            </div>
          ) : (
            <div className="item-grid">
              {filteredItems.map((item) => {
                const CategoryIcon = iconForCategory(item.category);
                const possibleMatch = findStrongestOppositeMatch(item, activeItems);
                const unclearTitle = isPlaceholderLikeTitle(item.title);
                const displayTitle = unclearTitle ? "Needs a clearer item name" : item.title;
                return (
                  <article className="item-card" key={item.id}>
                    <div className={item.item_type === "lost" ? "item-visual visual-lost" : "item-visual visual-found"}>
                      <span className={item.item_type === "lost" ? "type-pill type-lost" : "type-pill type-found"}>{item.item_type === "lost" ? "LOST ITEM" : "FOUND ITEM"}</span>
                      {possibleMatch && <span className="match-score-pill"><Sparkles size={12} /> Strong match · {possibleMatch.matchScore}/100</span>}
                      {item.image_url && !unclearTitle && <img className="item-photo" src={item.image_url} alt={item.title} loading="lazy" onError={(event)=>{event.currentTarget.style.display="none";}}/>}
                      <CategoryIcon className="item-fallback-icon" size={48} strokeWidth={1.2} />
                      <span className="visual-corner">{item.category}</span>
                    </div>
                    <div className="item-content">
                      <div className="item-meta"><span><Clock3 size={13} /> {formatDateTime(item.occurred_at ?? item.created_at)}</span><span className="meta-dot">·</span><span>{item.campus}</span></div>
                      <h3>{displayTitle}</h3>
                      {unclearTitle && <p className="report-quality-note">This title looks like a placeholder, so the photo is hidden until the report has a clearer item name.</p>}
                      <p className="item-location"><MapPin size={14} /> {item.location}</p>
                      {item.description && <p className="item-description">{item.description}</p>}
                      {possibleMatch && <div className="possible-match-note">
                        <Sparkles size={15} />
                        <span><strong>Possible match:</strong> {possibleMatch.item_type} “{isPlaceholderLikeTitle(possibleMatch.title) ? "unclear item" : possibleMatch.title}” · {possibleMatch.matchScore}/100</span>
                        <button type="button" onClick={() => void showMatches(item)}>Compare</button>
                      </div>}
                      <div className="item-footer">
                        <span className="category-tag"><Tag size={12} /> {item.category}</span>
                        <button
                          className={savedItemIds.includes(item.id) ? "save-report-button is-saved" : "save-report-button"}
                          type="button"
                          aria-label={savedItemIds.includes(item.id) ? `Remove ${item.title} from saved reports` : `Save ${item.title} for later`}
                          aria-pressed={savedItemIds.includes(item.id)}
                          onClick={() => toggleSavedItem(item.id)}
                        ><Bookmark size={15} fill={savedItemIds.includes(item.id) ? "currentColor" : "none"} /> {savedItemIds.includes(item.id) ? "Saved" : "Save"}</button>
                        <button className="match-link" onClick={() => void showMatches(item)}><ArrowRight size={15} /> {possibleMatch ? "Compare match" : "Find possible matches"}</button>
                        {isSupabaseConfigured && currentUser && item.owner_id !== currentUser.id && item.owner_id && (
                          <button className="match-link" type="button" onClick={() => openContact(item)}>Contact owner</button>
                        )}
                      </div>
                      {currentUser?.id === item.owner_id && <button className="resolve-link" onClick={() => void resolveItem(item)}>Mark resolved</button>}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          {!loading && hasMoreReports && <div className="load-more-wrap">
            <button className="button button-outline load-more-button" type="button" disabled={loadingMore} onClick={() => void loadItems(true)}>
              {loadingMore ? "Loading more reports…" : "Load more reports"}
            </button>
            <span>Search and filters apply to the reports loaded so far.</span>
          </div>}
          <div className="found-report-cta">
            <div>
              <span className="eyebrow">HELP SOMEONE GET IT BACK</span>
              <h3>Found something that belongs to someone else?</h3>
              <p>Register the item so its owner can search for it and identify it.</p>
            </div>
            <button className="button button-primary" type="button" onClick={() => openReport("found")}>
              <Plus size={17} /> I found something — Report it <ArrowRight size={17} />
            </button>
          </div>
        </section>

        <section className="community-promo">
          <div>
            <div className="eyebrow">BE READY BEFORE YOU LOSE IT</div>
            <h2>Register your valuables with FindIt AI.</h2>
            <p>Keep a record of the belongings that matter. If something goes missing, you’ll have the details ready to help identify it.</p>
          </div>
          <button className="button button-primary" onClick={() => document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" })}>Search items <ArrowRight size={17} /></button>
        </section>

        <section className="how-section" id="how-it-works">
          <div className="eyebrow">SEARCH. MATCH. RECONNECT.</div>
          <h2>Lost & found, made simple.</h2>
          <div className="how-grid">
            <div className="how-card"><span className="how-number">01</span><span className="how-icon"><UploadCloud size={22} /></span><h3>Post a photo</h3><p>Share a photo and a few details about the item you lost or found.</p></div>
            <div className="how-card"><span className="how-number">02</span><span className="how-icon"><Sparkles size={22} /></span><h3>Compare possible matches</h3><p>FindIt ranks opposite-type reports using item names, categories, campus and location details.</p></div>
            <div className="how-card"><span className="how-number">03</span><span className="how-icon"><BadgeCheck size={22} /></span><h3>Verify & reconnect</h3><p>Check the details privately and arrange a safe handover.</p></div>
          </div>
        </section>

        <section className="community-overview" id="organizations" aria-labelledby="community-overview-title">
          <div className="community-overview-inner">
            <div className="community-overview-heading">
              <div>
                <span className="eyebrow"><Globe2 size={14} /> YOUR COMMUNITY BOARD</span>
                <h2 id="community-overview-title">Real reports. Useful next steps.</h2>
                <p>Everything here comes from the active reports on this board. Browse the latest posts, then compare a possible match before arranging a handover.</p>
              </div>
              <div className="community-overview-count" aria-live="polite">
                <strong>{loading ? "—" : activeItems.length}</strong>
                <span>{loading ? "Loading reports" : activeItems.length === 1 ? "active report" : "active reports"}</span>
              </div>
            </div>
            <div className="community-overview-stats">
              <div><span className="overview-stat-icon lost"><Search size={17} /></span><strong>{loading ? "—" : lostCount}</strong><span>People looking for lost items</span></div>
              <div><span className="overview-stat-icon found"><Check size={17} /></span><strong>{loading ? "—" : foundCount}</strong><span>Items reported as found</span></div>
              <div><span className="overview-stat-icon safe"><ShieldCheck size={17} /></span><strong>Private</strong><span>Contact details stay protected</span></div>
            </div>
            <div className="community-next-steps">
              <div className="next-step-card next-step-search">
                <span className="next-step-icon"><Search size={18} /></span>
                <span className="eyebrow">START WITH THE BOARD</span>
                <h3>Look for the other side of the story.</h3>
                <p>A lost report may pair with a found report. Compare the details before contacting anyone.</p>
                <button type="button" onClick={() => document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" })}>Browse reports <ArrowRight size={15} /></button>
              </div>
              <div className="next-step-card next-step-match">
                <span className="next-step-icon"><Sparkles size={18} /></span>
                <span className="eyebrow">HOW MATCHES WORK</span>
                <h3>Signals point to a lead, not a verdict.</h3>
                <p>FindIt compares item names, category, campus, location and dates. Confirm distinctive details privately.</p>
                <span className="next-step-footnote"><ShieldCheck size={14} /> Contact details remain private</span>
              </div>
            </div>
            <div className="community-safety-note"><ShieldCheck size={20} /><p><strong>Meet safely.</strong> Treat match suggestions as clues, verify a distinctive detail privately, and choose a public handover place. Never post passwords, full ID numbers or other sensitive details.</p></div>
          </div>
        </section>

        <section className="faq-section" aria-labelledby="faq-title">
          <div className="faq-intro">
            <span className="eyebrow">GOOD TO KNOW</span>
            <h2 id="faq-title">A few helpful answers.</h2>
            <p>FindIt AI helps people discover possible matches while keeping personal details protected.</p>
          </div>
          <div className="faq-list">
            <details><summary>How do I report something I lost?</summary><p>Choose “I lost something”, add the item name, category, last-seen location and a photo, then submit your report.</p></details>
            <details><summary>How are possible matches ranked?</summary><p>This browser demo compares item names, descriptions, categories, campus, country and location. It does not run an AI model or compare image contents.</p></details>
            <details><summary>Can I report an item I found?</summary><p>Yes. Select “I found something” and include where and when you found it so its owner has useful clues.</p></details>
            <details><summary>Is a visual match proof that an item is mine?</summary><p>No. A match is only a suggestion. Confirm distinctive details privately before arranging a safe handover.</p></details>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="footer-main">
          <div className="footer-brand-column">
            <a className="brand" href="#discover" aria-label="FindIt AI home"><span className="brand-mark"><MapPin size={20} fill="currentColor" /></span><span className="brand-word">FindIt <span className="brand-ai">AI</span></span></a>
            <p>Helping campus communities bring lost belongings back to the people who matter.</p>
            <span className="footer-status"><span className="live-dot" /> FindIt AI community platform</span>
          </div>
          <div className="footer-column"><strong>For individuals</strong><a href="#community-board">Search items</a><button onClick={() => openReport("lost")}>Report a lost item</button><button onClick={() => openReport("found")}>Report a found item</button><a href="#how-it-works">How it works</a></div>
          <div className="footer-column"><strong>For organizations</strong><a href="#organizations">Campus solutions</a><a href="#organizations">Events & venues</a><a href="#organizations">Community partnerships</a></div>
          <div className="footer-column"><strong>FindIt AI</strong><a href="#discover">About the platform</a><a href="#faq-title">Help & FAQs</a><a href="#discover">Privacy-first design</a></div>
        </div>
        <div className="footer-bottom"><span>© {new Date().getFullYear()} FindIt AI. All rights reserved.</span><span>Designed for safer, simpler reunions.</span></div>
      </footer>

      {showAuth && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowAuth(false); }}>
          <section className="modal auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
            <div className="modal-header">
              <div>
  <div className="eyebrow">
    <ShieldCheck size={13} /> {isSupabaseConfigured ? "SECURE ACCOUNT" : "LOCAL DEMO PROFILE"}
  </div>

  <h2 id="auth-title">
    {authMode === "login"
      ? "Welcome back"
      : isSupabaseConfigured ? "Create your account" : "Create a demo profile"}
  </h2>

  <p>
    {isSupabaseConfigured
      ? "Your account is protected by Supabase Authentication. Use your email and a unique password."
      : "This profile is stored in this browser only. It is not a shared or secure account."}
  </p>
</div>
            </div>
            {authError && <div className="alert alert-error" role="alert">{authError}</div>}
            <form className="report-form auth-form" onSubmit={submitAuth}>
              {authMode === "register" && (
  <label className="field-label">Your country
    <select value={authCountry} onChange={(event) => setAuthCountry(event.target.value)}>
      <option>South Korea</option><option>United States</option><option>United Kingdom</option><option>Uzbekistan</option><option>Japan</option><option>Canada</option><option>Australia</option><option>Germany</option><option>France</option><option>Singapore</option><option>United Arab Emirates</option>
    </select>
  </label>
)}
<label className="field-label">
  Email address
  <input
    type="email"
    required
    autoComplete="email"
    value={authEmail}
    onChange={(event) => setAuthEmail(event.target.value)}
    placeholder="you@university.edu"
  />
</label>
              {isSupabaseConfigured ? (
                <label className="field-label">Password
                  <input
                    type="password"
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete={authMode === "login" ? "current-password" : "new-password"}
                    value={authPassword}
                    onChange={(event) => setAuthPassword(event.target.value)}
                    placeholder="At least 8 characters"
                  />
                </label>
              ) : (
                <p className="privacy-note">Demo mode only: no password is used and this profile cannot be shared across devices.</p>
              )}
              <button className="button button-primary submit-button" type="submit" disabled={authBusy}>{authBusy ? "Please wait..." : authMode === "login" ? "Sign in" : "Create account"} <ArrowRight size={17} /></button>
            </form>
            <p className="auth-switch">{authMode === "login" ? "New to FindIt AI?" : "Already have an account?"} <button onClick={() => { setAuthMode(authMode === "login" ? "register" : "login"); setAuthError(""); }}>{authMode === "login" ? "Create an account" : "Sign in"}</button></p>
          </section>
        </div>
      )}

      {showReport && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowReport(false); }}>
          <section className="modal report-modal" role="dialog" aria-modal="true" aria-labelledby="report-title">
            <div className="modal-header">
              <div><div className="eyebrow">CAMPUS COMMUNITY</div><h2 id="report-title">Create a report</h2><p>Give the community enough detail to help.</p></div>
              <button className="icon-button" onClick={() => setShowReport(false)} aria-label="Close report form"><X size={20} /></button>
            </div>
            <div className="type-switch">
              <button className={reportType === "lost" ? "type-option active-lost" : "type-option"} onClick={() => setReportType("lost")}><Search size={16} /> I lost this</button>
              <button className={reportType === "found" ? "type-option active-found" : "type-option"} onClick={() => setReportType("found")}><Check size={16} /> I found this</button>
            </div>
            <form onSubmit={submitReport} className="report-form">
              {error && <div className="alert alert-error" role="alert">{error}</div>}
              <label className="field-label">Item name<input required minLength={2} maxLength={120} value={form.title} onChange={(event) => updateForm("title", event.target.value)} placeholder="e.g. Black leather wallet" /><span className="field-hint">Use the name someone would recognize, not a test word.</span></label>
              <div className="form-row">
                <label className="field-label">Category<select value={form.category} onChange={(event) => updateForm("category", event.target.value)}><option>Electronics</option><option>Accessories</option><option>Documents</option><option>Books</option><option>Clothing</option><option>Personal item</option><option>Other</option></select><ChevronDown className="select-chevron" size={15} /></label>
                <label className="field-label">Campus<input required minLength={2} maxLength={120} value={form.campus} onChange={(event) => updateForm("campus", event.target.value)} /></label>
              </div>
              <label className="field-label event-date-field">
                <span>{reportType === "lost" ? "Date you lost this item" : "Date you found this item"}</span>
                <input
                  type="date"
                  required
                  max={toLocalDateTimeInput().slice(0, 10)}
                  value={form.occurred_at.slice(0, 10)}
                  onChange={(event) => updateForm("occurred_at", event.target.value ? `${event.target.value}T${form.occurred_at.slice(11, 16) || "12:00"}` : form.occurred_at)}
                  aria-label={reportType === "lost" ? "Date you lost this item" : "Date you found this item"}
                />
              </label>
              <div className="field-label"><span>Where was it {reportType === "lost" ? "last seen" : "found"}? <span className="required-label">Choose on map</span></span><GoogleMapPicker country={country} value={selectedLocation} onChange={setSelectedLocation} /></div>
              <label className="field-label">Additional details <span className="optional-label">Optional</span><textarea maxLength={1000} rows={3} value={form.description} onChange={(event) => updateForm("description", event.target.value)} placeholder="Color, brand, or other helpful details..." /></label>
              <label className="field-label">Item photo <span className="required-label">Required</span>
                <span className="upload-box">
                  {previewUrl ? <img src={previewUrl} alt="Selected item preview" className="upload-preview" /> : <span className="upload-placeholder"><UploadCloud size={25} /><strong>Choose an image</strong><small>JPG, PNG or WEBP · up to 5 MB</small></span>}
                  <input
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    required
                    onChange={(event) => {
                      const file = event.currentTarget.files?.[0] ?? null;
                      if (!file) {
                        setSelectedFile(null);
                        return;
                      }
                      const allowedTypes = ["image/jpeg", "image/png", "image/webp"];
                      if (!allowedTypes.includes(file.type)) {
                        setSelectedFile(null);
                        setError("Choose a JPG, PNG, or WEBP image.");
                        event.currentTarget.value = "";
                        return;
                      }
                      if (file.size > 5 * 1024 * 1024) {
                        setSelectedFile(null);
                        setError("Your image must be smaller than 5 MB.");
                        event.currentTarget.value = "";
                        return;
                      }
                      setError("");
                      setSelectedFile(file);
                    }}
                  />
                </span>
              </label>
              <p className="privacy-note"><ShieldCheck size={15} /> {isSupabaseConfigured ? "Photos are uploaded to the shared FindIt AI photo bucket." : "Photos are stored in this browser only."} Avoid including personal contact details or sensitive information in photos or descriptions.</p>
              {!currentUser && <p className="map-status map-error" role="status">Please sign in before submitting a report.</p>}
              <button className="button button-primary submit-button" type="submit" disabled={submitting}>{submitting ? "Submitting report..." : "Submit report"} <ArrowRight size={17} /></button>
            </form>
          </section>
        </div>
      )}

      {matchesFor && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setMatchesFor(null); }}>
          <section className="modal matches-modal" role="dialog" aria-modal="true" aria-labelledby="matches-title">
            
<div className="modal-header">
  <div>
    <div className="eyebrow">
      <Search size={13} /> LOCAL TEXT MATCHING
    </div>

    <h2 id="matches-title">Possible matches</h2>

    <p>
      For "{matchesFor.title}" · {matchesFor.item_type} report
    </p>
  </div>

  <button
    className="icon-button"
    onClick={() => setMatchesFor(null)}
    aria-label="Close matches"
  >
    <X size={20} />
  </button>
</div>

{matches.length === 0 ? (
  <div className="empty-state compact">
    <span className="empty-icon">
      <Search size={24} />
    </span>
    <strong>No strong matches yet</strong>
    <p>
      Try adding more details or check again when new
      reports are available.
    </p>
  </div>
) : (
  <div className="match-results">
    {matches.map((match) => (
      <div className="match-result" key={match.id}>
        <div className="match-result-icon">
          <Package size={22} />
        </div>

        <div className="match-result-info">
          <strong>{match.title}</strong>

          <span>
            {match.item_type} · {match.category}
          </span>

          <small>
            <MapPin size={12} />
            {match.campus} · {match.location}
          </small>

          <small>
            {match.matchReasons.join(" · ")}
          </small>
        </div>

        <div className="similarity">
          <strong>{match.matchScore}/100</strong>
          <span>match points</span>
          {match.owner_id !== currentUser?.id && <button className="match-link" type="button" onClick={() => openContact(match)}>Contact owner</button>}
        </div>
      </div>
    ))}
  </div>
)}

<p className="match-disclaimer">
  <ShieldCheck size={15} />
  Suggestions use report text, category, map distance and report dates.
  This is not AI or image recognition, and a match does
  not prove ownership.
</p>

          </section>
        </div>
      )}
      {contactItem && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setContactItem(null); }}>
          <section className="modal report-modal" role="dialog" aria-modal="true" aria-labelledby="contact-title">
            <div className="modal-header">
              <div><div className="eyebrow">PRIVATE CONTACT REQUEST</div><h2 id="contact-title">Contact the report owner</h2><p>{contactItem.title} · {contactItem.campus}</p></div>
              <button className="icon-button" type="button" onClick={() => setContactItem(null)} aria-label="Close contact form"><X size={20}/></button>
            </div>
            <form className="report-form" onSubmit={sendContactRequest}>
              <label className="field-label">Your message
                <textarea minLength={10} maxLength={1200} required rows={5} value={contactMessage} onChange={(event) => setContactMessage(event.target.value)} placeholder="Explain why you think this may be a match. Do not share sensitive personal information." />
              </label>
              <p className="privacy-note"><ShieldCheck size={15}/> Your email address is not shown publicly. Only the report owner can read this private request.</p>
              <button className="button button-primary submit-button" type="submit" disabled={contactBusy}>{contactBusy ? "Sending..." : "Send private request"} <ArrowRight size={17}/></button>
            </form>
          </section>
        </div>
      )}

      {showInbox && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowInbox(false); }}>
          <section className="modal matches-modal" role="dialog" aria-modal="true" aria-labelledby="inbox-title">
            <div className="modal-header">
              <div><div className="eyebrow">PRIVATE MESSAGES</div><h2 id="inbox-title">Your inbox</h2><p>Requests about your reports and replies to requests you sent.</p></div>
              <div className="row" style={{ gap: "8px" }}>
                <button className="button button-outline button-small" type="button" onClick={() => {
                  if (backendSession && currentUser) {
                    void listContactRequests(currentUser.id, backendSession.access_token).then(setContactRequests).catch((err) => setError(err instanceof Error ? err.message : "Could not refresh inbox."));
                  }
                }}>Refresh</button>
                <button className="icon-button" type="button" onClick={() => setShowInbox(false)} aria-label="Close inbox"><X size={20}/></button>
              </div>
            </div>
            {contactRequests.length === 0 ? (
              <div className="empty-state compact"><strong>No contact requests yet</strong><p>When someone contacts you about a report, it will appear here.</p></div>
            ) : (
              <div className="match-results">
                {contactRequests.map((request) => {
                  const received = request.owner_id === currentUser?.id;
                  const relatedItem = items.find((item) => item.id === request.item_id);
                  return (
                    <article className="match-result" key={request.id}>
                      <div className="match-result-info">
                        <strong>{received ? "Request about your report" : "Your sent request"}{relatedItem ? `: ${relatedItem.title}` : ""}</strong>
                        <span>{request.status.toUpperCase()} · {new Date(request.created_at).toLocaleString()}</span>
                        <p>{request.message}</p>
                        {request.owner_reply && <small>Owner reply: {request.owner_reply}</small>}
                        {received && request.status === "pending" && (
                          <div className="form-row">
                            <button className="button button-primary button-small" type="button" disabled={contactBusy} onClick={() => void updateContactRequest(request, "accepted")}>Accept</button>
                            <button className="button button-outline button-small" type="button" disabled={contactBusy} onClick={() => void updateContactRequest(request, "declined")}>Decline</button>
                          </div>
                        )}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}

    </div>
  );
}
