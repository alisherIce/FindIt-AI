import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import GoogleMapPicker from "./components/GoogleMapPicker";
import DateRangePicker, { type DateRangeValue } from "./components/DateRangePicker";
import {
  isPlaceholderLikeTitle,
  MINIMUM_MATCH_SUGGESTION_SCORE,
  normalizeSearchText,
  scorePotentialMatch,
  strongestOppositeMatch,
  type ScoredMatch
} from "./lib/matching";
import {
  formatCountry,
  LANGUAGES,
  localeFor,
  translate,
  translateMessage,
  translateMatchReason,
  type LanguageCode,
  type TranslationKey,
} from "./lib/i18n";
import { readLocalValue, removeLocalValue, writeLocalValue } from "./lib/storage";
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
  Mail,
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

const countryOptions = [
  ["South Korea", "🇰🇷"], ["United States", "🇺🇸"], ["United Kingdom", "🇬🇧"], ["Uzbekistan", "🇺🇿"],
  ["Japan", "🇯🇵"], ["Canada", "🇨🇦"], ["Australia", "🇦🇺"], ["Germany", "🇩🇪"], ["France", "🇫🇷"],
  ["Italy", "🇮🇹"], ["Spain", "🇪🇸"], ["Netherlands", "🇳🇱"], ["Switzerland", "🇨🇭"], ["Sweden", "🇸🇪"],
  ["Norway", "🇳🇴"], ["Singapore", "🇸🇬"], ["Malaysia", "🇲🇾"], ["Türkiye", "🇹🇷"],
  ["United Arab Emirates", "🇦🇪"], ["India", "🇮🇳"], ["China", "🇨🇳"], ["Brazil", "🇧🇷"], ["Mexico", "🇲🇽"],
  ["New Zealand", "🇳🇿"], ["All countries", "🌐"],
] as const;

const quickSearchClues = [["clueWallet", "Wallet"], ["cluePhone", "Phone"], ["clueKeys", "Keys"], ["clueStudentId", "Student ID"]] as const;

function iconForCategory(category: string) {
  const key = category.toLowerCase();
  const match = Object.entries(categoryIcons).find(([name]) => key.includes(name));
  return match?.[1] ?? Package;
}

function categoryLabel(category: string, t: (key: TranslationKey) => string) {
  const categoryKeys: Record<string, TranslationKey> = {
    electronics: "electronics",
    accessories: "accessories",
    documents: "documents",
    books: "books",
    clothing: "clothing",
    "personal item": "personalItem",
    "personal items": "personalItems",
    keys: "keys",
    other: "other",
  };
  return categoryKeys[category.trim().toLowerCase()]
    ? t(categoryKeys[category.trim().toLowerCase()])
    : category;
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

function formatDateTime(value: string, locale: string, fallback: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return new Intl.DateTimeFormat(locale, {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit"
  }).format(date);
}

function itemTimestamp(item: Item) {
  const timestamp = Date.parse(item.occurred_at ?? item.created_at);
  return Number.isFinite(timestamp) ? timestamp : 0;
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

function useDialogAccessibility(isOpen: boolean, onClose: () => void) {
  const dialogRef = useRef<HTMLElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!isOpen || !dialog) return;

    const previouslyFocused = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    const focusableSelector = [
      "a[href]",
      "button:not([disabled])",
      "input:not([disabled])",
      "select:not([disabled])",
      "textarea:not([disabled])",
      "[tabindex]:not([tabindex='-1'])",
    ].join(",");
    const getFocusableElements = () => Array.from(
      dialog.querySelectorAll<HTMLElement>(focusableSelector)
    ).filter((element) => (
      !element.hasAttribute("hidden") &&
      element.getAttribute("aria-hidden") !== "true" &&
      getComputedStyle(element).visibility !== "hidden" &&
      element.getClientRects().length > 0
    ));

    const focusable = getFocusableElements();
    if (focusable.length > 0) focusable[0].focus();
    else {
      dialog.tabIndex = -1;
      dialog.focus();
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      const openDialogs = Array.from(document.querySelectorAll<HTMLElement>('.modal[aria-modal="true"]'));
      if (openDialogs[openDialogs.length - 1] !== dialog) return;

      if (event.key === "Escape") {
        // Let nested pickers such as the date calendar close before their parent dialog.
        if (dialog.querySelector('[role="dialog"]')) return;
        event.preventDefault();
        onCloseRef.current();
        return;
      }

      if (event.key !== "Tab") return;
      const currentFocusable = getFocusableElements();
      if (currentFocusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = currentFocusable[0];
      const last = currentFocusable[currentFocusable.length - 1];
      if (event.shiftKey && (document.activeElement === first || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (document.activeElement === last || !dialog.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, [isOpen]);

  return dialogRef;
}

function initialLanguage(): LanguageCode {
  const savedLanguage = readLocalValue("findit_language");
  if (LANGUAGES.some((entry) => entry.code === savedLanguage)) {
    return savedLanguage as LanguageCode;
  }

  const browserLanguage = typeof navigator === "undefined" ? "en" : navigator.language.split("-")[0].toLowerCase();
  return LANGUAGES.find((entry) => entry.code === browserLanguage)?.code ?? "en";
}

export default function App() {
  const [language, setLanguage] = useState<LanguageCode>(initialLanguage);
  const t = (key: TranslationKey) => translate(language, key);
  const locale = localeFor(language);
  useEffect(() => {
    writeLocalValue("findit_language", language);
    document.documentElement.lang = language;
    document.title = translate(language, "pageTitle");
    document.querySelector('meta[name="description"]')?.setAttribute("content", translate(language, "pageDescription"));
  }, [language]);

  const [items, setItems] = useState<Item[]>([]);
  const [token, setToken] = useState(() => readLocalValue(DEMO_SESSION_KEY) ?? "");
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
  const authDialogRef = useDialogAccessibility(showAuth, () => setShowAuth(false));
  const reportDialogRef = useDialogAccessibility(showReport, () => setShowReport(false));
  const matchesDialogRef = useDialogAccessibility(Boolean(matchesFor), () => setMatchesFor(null));
  const contactDialogRef = useDialogAccessibility(Boolean(contactItem), () => setContactItem(null));
  const inboxDialogRef = useDialogAccessibility(showInbox, () => setShowInbox(false));
  const [country, setCountry] = useState(() => readLocalValue("findit_profile_country") || "South Korea");
  const [selectedLocation, setSelectedLocation] = useState<{address:string;latitude:number;longitude:number}|null>(null);
  const [authCountry, setAuthCountry] = useState("South Korea");
  useEffect(() => { writeLocalValue("findit_profile_country", country); }, [country]);
  const [showResultsFilters, setShowResultsFilters] = useState(false);
  const [pickedRange, setPickedRange] = useState<DateRangeValue>({});
  const [sortOrder, setSortOrder] = useState<"newest" | "oldest" | "relevance">("newest");
  const [savedItemIds, setSavedItemIds] = useState<string[]>([]);
  const [showSavedOnly, setShowSavedOnly] = useState(false);
  const savedStorageKey = `findit_saved_reports:${currentUser?.id ?? "guest"}`;
  useEffect(() => {
    try {
      const stored: unknown = JSON.parse(readLocalValue(savedStorageKey) ?? "[]");
      setSavedItemIds(Array.isArray(stored) ? stored.filter((value): value is string => typeof value === "string") : []);
    } catch {
      setSavedItemIds([]);
    }
  }, [savedStorageKey]);

  async function toggleSavedItem(itemId: string) {
    const wasSaved = savedItemIds.includes(itemId);
    const next = wasSaved ? savedItemIds.filter((id) => id !== itemId) : [...savedItemIds, itemId];
    setSavedItemIds(next);
    writeLocalValue(savedStorageKey, JSON.stringify(next));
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
        const stored = readLocalValue(DEMO_ITEMS_KEY);
        if (stored) {
          const parsed: unknown = JSON.parse(stored);
          if (!Array.isArray(parsed)) throw new Error("Saved reports have an unsupported format.");
          setItems(parsed as Item[]);
        } else {
          const samples = createDemoItems();
          writeLocalValue(DEMO_ITEMS_KEY, JSON.stringify(samples));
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
        const sessionId = readLocalValue(DEMO_SESSION_KEY);
        const storedUsers: unknown = JSON.parse(readLocalValue(DEMO_USERS_KEY) ?? "[]");
        const users = Array.isArray(storedUsers) ? storedUsers as DemoUser[] : [];
        const user = users.find((entry) => entry.id === sessionId);
        if (user) setCurrentUser({ id: user.id, email: user.email });
        else {
          removeLocalValue(DEMO_SESSION_KEY);
          setToken("");
        }
      } catch {
        removeLocalValue(DEMO_SESSION_KEY);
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
          const users: DemoUser[] = JSON.parse(readLocalValue(DEMO_USERS_KEY) ?? "[]");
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
  () => items.filter((item) => item.status === "active" && !isPlaceholderLikeTitle(item.title)),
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
        Promise.resolve(readLocalValue(savedStorageKey))
      ]);
      const parsed: unknown = JSON.parse(rawLocal ?? "[]");
      const localIds = Array.isArray(parsed)
        ? parsed.filter((value): value is string => typeof value === "string" && activeItems.some((item) => item.id === value))
        : [];
      const mergedIds = [...new Set([...remoteIds, ...localIds])];
      if (cancelled) return;
      setSavedItemIds(mergedIds);
      writeLocalValue(savedStorageKey, JSON.stringify(mergedIds));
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
  const canonicalClue = quickSearchClues.find(([key]) => normalizeSearchText(translate(language, key)) === term)?.[1];
  const queryTerm = canonicalClue ? normalizeSearchText(canonicalClue) : term;
  const searchTerms = canonicalClue ? [term, queryTerm] : [term];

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
        categoryLabel(item.category, (key) => translate(language, key)),
        item.campus,
        item.country ?? "",
        formatCountry(language, item.country ?? "South Korea"),
        item.location,
        item.description
      ].some((value) =>
        searchTerms.some((query) => normalizeSearchText(value).includes(query))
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
    const displayCategory = normalizeSearchText(categoryLabel(item.category, (key) => translate(language, key)));
    const displayCountry = normalizeSearchText(formatCountry(language, item.country ?? "South Korea"));
    if (title === queryTerm) return 5;
    if (title.startsWith(queryTerm)) return 4;
    if (title.includes(queryTerm)) return 3;
    if (category.includes(queryTerm) || displayCategory.includes(term)) return 2;
    if (location.includes(queryTerm) || normalizeSearchText(item.campus).includes(queryTerm) || displayCountry.includes(term)) return 1;
    if (normalizeSearchText(item.description).includes(queryTerm)) return 0.5;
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
}, [activeItems, filter, categoryFilter, country, search, language, pickedRange, sortOrder, showSavedOnly, savedItemIds]);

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
    const chosenCountry = authMode === "register" ? authCountry : (readLocalValue(`findit_profile_country:${email}`) || country);
    setCountry(chosenCountry);
    writeLocalValue("findit_profile_country", chosenCountry);
    writeLocalValue(`findit_profile_country:${email}`, chosenCountry);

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
        const savedCountry = session.user.user_metadata?.country || readLocalValue("findit_profile_country:" + email) || country;
        setCountry(savedCountry);
        writeLocalValue("findit_profile_country:" + email, savedCountry);
        setNotice("You are signed in to FindIt AI.");
      }
    } else {
      const users: DemoUser[] = JSON.parse(readLocalValue(DEMO_USERS_KEY) ?? "[]");
      let user = users.find((entry) => entry.email.toLowerCase() === email);
      if (authMode === "register") {
        if (user) throw new Error("A demo profile with this email already exists.");
        user = { id: crypto.randomUUID(), email };
        users.push(user);
      } else if (!user) {
        throw new Error("No local profile exists. Create a demo profile first.");
      }
      writeLocalValue(DEMO_USERS_KEY, JSON.stringify(users));
      writeLocalValue(DEMO_SESSION_KEY, user.id);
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
        removeLocalValue(DEMO_SESSION_KEY);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "The server could not revoke the session; this browser has still been signed out.");
      if (isSupabaseConfigured) removeLocalValue("findit_supabase_session");
    } finally {
      setToken("");
      setCurrentUser(null);
      setBackendSession(null);
      setNotice("You have signed out.");
    }
  }

  
async function submitReport(event: FormEvent<HTMLFormElement>) {
  event.preventDefault();
  if (isPlaceholderLikeTitle(form.title)) {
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
      writeLocalValue(DEMO_ITEMS_KEY, JSON.stringify(nextItems));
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
      .map((candidate) => scorePotentialMatch(item, candidate))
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
        setMatchesFor(null);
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
    setContactMessage(t("contactMessageDefault").replace("{title}", item.title));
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
        if (!backendSession) throw new Error("Your session expired. Please sign in again.");
        await resolveBackendItem(item.id, currentUser.id, backendSession.access_token);
        setItems((current) => current.filter((entry) => entry.id !== item.id));
      } else {
        const nextItems = items.map((entry) => entry.id === item.id ? { ...entry, status: "resolved" } : entry);
        writeLocalValue(DEMO_ITEMS_KEY, JSON.stringify(nextItems));
        setItems(nextItems);
      }
      setNotice("Your report was marked as resolved.");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not resolve this report.");
    }
  }

  return (
    <div className="app-shell" lang={language}>
      <a className="skip-link" href="#main-content">{t("skipToContent")}</a>
      <header className="topbar is-visible">
        <a className="brand" href="#discover" aria-label={t("home")}>
          <span className="brand-mark"><MapPin size={22} fill="currentColor" strokeWidth={2.5} /></span>
          <span className="brand-word">FindIt <span className="brand-ai">AI</span></span>
        </a>
        <nav className="top-nav" aria-label={t("mainNavigation")}>
          <a className="nav-active" href="#discover">{t("navSearch")}</a>
          <a href="#how-it-works">{t("navHow")}</a>
          <a href="#organizations">{t("navOrganizations")}</a>
        </nav>
        <div className="topbar-right">
          <label className="language-switcher" title={t("language")}>
            <Globe2 size={15} aria-hidden="true" />
            <span className="language-switcher-label" aria-hidden="true">{t("language")}</span>
            <select value={language} aria-label={t("language")} onChange={(event) => setLanguage(event.target.value as LanguageCode)}>
              {LANGUAGES.map((entry) => <option key={entry.code} value={entry.code}>{entry.label}</option>)}
            </select>
          </label>
          <button className="country-nav" type="button" aria-label={`${t("changeCountry")}: ${formatCountry(language, country)}`} title={t("changeCountry")} onClick={() => { const selector = document.getElementById("country-select"); selector?.scrollIntoView({ behavior: "smooth", block: "center" }); selector?.focus(); }}><Globe2 size={17} /> <span>{country === "All countries" ? t("everywhere") : formatCountry(language, country)}</span> <ChevronDown size={14} /></button>
          <button className="help-nav" type="button" aria-label={t("help")} onClick={() => document.getElementById("faq-title")?.scrollIntoView({ behavior: "smooth" })}><CircleHelp size={18} /> <span>{t("help")}</span></button>
          {isSupabaseConfigured && currentUser && <button className="button button-outline button-small inbox-nav-button" type="button" aria-label={t("inbox")} onClick={() => setShowInbox(true)}><Mail size={15} /><span>{t("inbox")} {contactRequests.filter((request) => request.owner_id === currentUser.id && request.status === "pending").length > 0 ? `(${contactRequests.filter((request) => request.owner_id === currentUser.id && request.status === "pending").length})` : ""}</span></button>}
          {currentUser ? (
            <div className="account-actions">
              <span className="account-email">{currentUser.email}</span>
              <button className="icon-button signout-button" type="button" onClick={signOut} aria-label={t("signOut")} title={t("signOut")}><LogOut size={16} /></button>
            </div>
          ) : (
            <button className="button button-outline button-small" type="button" onClick={() => { setAuthError(""); setAuthMode("login"); setShowAuth(true); }}>{t("signIn")}</button>
          )}
          <button className="button button-dark button-small report-nav-button" type="button" aria-label={t("reportItem")} onClick={() => openReport("lost")}>
            <Plus size={16} /> <span>{t("reportItem")}</span>
          </button>
        </div>
      </header>

      <main id="main-content">
        <section className="hero" id="discover">
          <div className="hero-copy">
            <div className="eyebrow"><Sparkles size={14} /> {t("heroEyebrow")}</div>
            <h1>{t("heroTitleOne")}<br /><span>{t("heroTitleTwo")}</span></h1>
            <p className="hero-description">
              {isSupabaseConfigured
                ? t("heroDescCloud")
                : t("heroDescDemo")}
            </p>
            <div className="hero-search">
              <label className="hero-country"><Globe2 size={18} /><select id="country-select" value={country} onChange={(event) => setCountry(event.target.value)} aria-label={t("chooseCountry")}>
                {countryOptions.map(([name, flag]) => <option key={name} value={name}>{flag}  {formatCountry(language, name)}</option>)}
              </select><ChevronDown size={14} /></label>
              <label className="hero-query"><Search size={19} />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") { setFilter("found"); setShowResultsFilters(true); document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" }); } }}
                placeholder={t("heroSearchPlaceholder")}
                aria-label={t("searchLostAndFound")}
              /></label>
              <button className="hero-search-submit" type="button" aria-label={t("search")} onClick={() => { setFilter("found"); setShowResultsFilters(true); document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" }); }}><Search size={21} /></button>
            </div>
            <div className="hero-actions hero-search-prompt">
              <span><Search size={15} /> {t("searchFoundFirst")}</span>
              <button className="button button-primary" type="button" onClick={() => { setFilter("found"); setShowResultsFilters(true); document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" }); }}>
                {t("browseRecentFinds")} <ArrowUpRight size={17} />
              </button>
            </div>
          <div className="hero-quick-links">
              <span>{t("pickClue")}</span>
              {quickSearchClues.map(([key, term]) => (
                <button key={term} type="button" onClick={() => { setSearch(t(key)); setFilter("found"); setShowResultsFilters(true); document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" }); }}>{t(key)}</button>
              ))}
            </div>
            <div className="trust-line"><ShieldCheck size={16} /> {isSupabaseConfigured ? t("trustShared") : t("trustDemo")}</div>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="hero-match-grid" />
            <div className="hero-visual-label"><span className="live-dot" /> {t("matchStarts")}</div>
            <article className="hero-item-card hero-item-lost">
              <span className="hero-card-icon"><Wallet size={20} /></span>
              <span className="hero-card-label">{t("lostReport")}</span>
              <strong>{t("heroMockLostItem")}</strong>
              <small><MapPin size={13} /> {t("heroMockCampusLibrary")} · {t("heroMockTimeOne")}</small>
            </article>
            <div className="hero-match-connector"><span><Sparkles size={16} /> {t("matchSignal")}</span><strong>84 <small>/ 100</small></strong><i /></div>
            <article className="hero-item-card hero-item-found">
              <span className="hero-card-icon"><BadgeCheck size={20} /></span>
              <span className="hero-card-label">{t("foundReport")}</span>
              <strong>{t("heroMockFoundItem")}</strong>
              <small><MapPin size={13} /> {t("heroMockMainLibrary")} · {t("heroMockTimeTwo")}</small>
            </article>
            <div className="hero-visual-footnote"><ShieldCheck size={15} /> {t("matchFootnote")}</div>
          </div>
        </section>

        <section className="partners-section" aria-label={t("partnersTitle")}>
          <h2 className="partner-intro">{t("partnersTitle")}</h2>
          <p className="partners-subtitle">{t("partnersSubtitle")}</p>
          <div className="partners-marquee">
            <div className="partners-track">
              <div className="partners-group">
                <span className="partner-logo partner-gachon"><span className="partner-symbol">C</span> {t("campusCommunities")}</span>
                <span className="partner-logo"><Building2 size={24}/> {t("campusLife")}</span>
                <span className="partner-logo"><GraduationCap size={25}/> {t("studentServices")}</span>
                <span className="partner-logo"><BookOpen size={24}/> {t("universityLibrary")}</span>
                <span className="partner-logo"><Bus size={25}/> {t("campusTransit")}</span>
                <span className="partner-logo"><ShieldCheck size={24}/> {t("campusSecurity")}</span>
              </div>
              <div className="partners-group" aria-hidden="true">
                <span className="partner-logo partner-gachon"><span className="partner-symbol">C</span> {t("campusCommunities")}</span>
                <span className="partner-logo"><Building2 size={24}/> {t("campusLife")}</span>
                <span className="partner-logo"><GraduationCap size={25}/> {t("studentServices")}</span>
                <span className="partner-logo"><BookOpen size={24}/> {t("universityLibrary")}</span>
                <span className="partner-logo"><Bus size={25}/> {t("campusTransit")}</span>
                <span className="partner-logo"><ShieldCheck size={24}/> {t("campusSecurity")}</span>
              </div>
            </div>
          </div>
        </section>

        <section className="proof-band" aria-label={t("productValueLabel")}>
          <div className="proof-copy">
            <div className="eyebrow">{t("proofEyebrow")}</div>
            <h2>{t("proofTitle")}</h2>
            <p>{t("proofDescription")}</p>
          </div>
          <div className="proof-points review-quote">
            <strong>{t("safeHandover")}</strong>
            <span>{t("productPrinciples")}</span>
          </div>
        </section>

        <section className="stats-row" aria-label={t("reportStatisticsLabel")}>
          <div className="stat-block"><span className="stat-icon stat-purple"><Package size={18} /></span><div><strong>{activeItems.length}</strong><span>{t("activeReports")}</span></div></div>
          <div className="stat-block"><span className="stat-icon stat-orange"><Search size={18} /></span><div><strong>{lostCount}</strong><span>{t("itemsLost")}</span></div></div>
          <div className="stat-block"><span className="stat-icon stat-green"><Check size={18} /></span><div><strong>{foundCount}</strong><span>{t("itemsFound")}</span></div></div>
        </section>

        <section className="list-section" id="community-board">
          {showResultsFilters && (
            <div className="results-searchbar" aria-label={t("filterReports")}>
              <label className="results-country"><Globe2 size={17} /><select value={country} onChange={(event) => setCountry(event.target.value)} aria-label={t("chooseCountry")}>
                {countryOptions.map(([name, flag]) => <option key={name} value={name}>{flag}  {formatCountry(language, name)}</option>)}
              </select><ChevronDown size={14} /></label>
              <label className="results-location"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("searchItemsPlaces")} aria-label={t("searchLostAndFound")} /></label>
              <div className="results-date"><DateRangePicker value={pickedRange} onChange={setPickedRange} language={language} /></div>
              <button className="results-search-button" type="button" onClick={() => document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" })} aria-label={t("search")}><Search size={19} /></button>
            </div>
          )}
          <div className="section-heading">
            <div>
              <div className="eyebrow">{t("boardEyebrow")}</div>
              <h2>{filter === "lost" ? t("boardTitleLost") : filter === "all" ? t("boardTitleAll") : t("boardTitleFound")}</h2>
              <p>{isSupabaseConfigured ? t("boardDescCloud") : t("boardDescDemo")}</p>
            </div>
            
          </div>

          <div className="toolbar">
            <div className="filter-tabs" role="tablist" aria-label={t("filterReports")}>
              {(["all", "lost", "found"] as const).map((value) => (
                <button
                  key={value}
                  className={filter === value ? "filter-tab selected" : "filter-tab"}
                  onClick={() => setFilter(value)}
                  role="tab"
                  aria-selected={filter === value}
                >
                  {value === "all" ? t("allReports") : value === "lost" ? t("lostItems") : t("foundItems")}
                </button>
              ))}
            </div>
            <label className="search-box">
              <Search size={17} />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("searchItemsPlaces")} aria-label={t("searchLostAndFound")} />
              <span className="search-shortcut"><Filter size={13} /></span>
            </label>
            <label className="category-control">{t("category")}
              <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} aria-label={t("category")}>
                <option value="all">{t("allCategories")}</option>
                {categories.map((category) => <option key={category} value={category}>{categoryLabel(category, t)}</option>)}
              </select>
            </label>
            <button className="refresh-reports-button" type="button" onClick={() => void loadItems()} disabled={loading} aria-label={t("refresh")}>
              <RefreshCw size={15} className={loading ? "refresh-icon spinning" : "refresh-icon"} />
              <span>{loading ? t("refreshing") : t("refresh")}</span>
            </button>
          </div>

          <div className="results-summary" aria-live="polite">
            <span>{loading ? t("loadingReports") : t("showingSummary").replace("{visible}", String(filteredItems.length)).replace("{total}", String(activeItems.length))}{!loading && hasMoreReports ? ` · ${t("moreReportsAvailable")}` : ""}</span>
            <div className="results-summary-actions">
              <button
                className={showSavedOnly ? "saved-filter-button active" : "saved-filter-button"}
                type="button"
                aria-pressed={showSavedOnly}
                onClick={() => setShowSavedOnly((current) => !current)}
              ><Bookmark size={15} /> {t("savedReports")} <span>{savedItemIds.length}</span></button>
              <label className="sort-control">{t("sortBy")}
                <select value={sortOrder} onChange={(event) => setSortOrder(event.target.value as "newest" | "oldest" | "relevance")} aria-label={t("sortBy")}>
                  <option value="newest">{t("newestFirst")}</option>
                  <option value="oldest">{t("oldestFirst")}</option>
                  <option value="relevance" disabled={!search.trim()}>{t("bestMatch")}</option>
                </select>
              </label>
              {(search || filter !== "found" || categoryFilter !== "all" || country !== "South Korea" || pickedRange.from || pickedRange.to || showSavedOnly) && (
                <button className="clear-filters-button" type="button" onClick={resetReportFilters}>{t("resetFilters")}</button>
              )}
            </div>
          </div>

          {error && <div className="alert alert-error" role="alert"><span>{translateMessage(language, error)}</span><div className="alert-actions"><button type="button" onClick={() => void loadItems()} disabled={loading}>{t("tryAgain")}</button><button type="button" onClick={() => setError("")} aria-label={t("dismissError")}><X size={16} /></button></div></div>}
          {notice && <div className="alert alert-success" role="status">{translateMessage(language, notice)}<button onClick={() => setNotice("")} aria-label={t("dismissMessage")}><X size={16} /></button></div>}

          {loading ? (
            <div className="empty-state"><div className="loader" /><strong>{t("loadingCampus")}</strong></div>
          ) : filteredItems.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon"><Compass size={26} /></span>
              <strong>{items.length === 0 ? t("boardReady") : t("noReports")}</strong>
              <p>{items.length === 0 ? t("firstPost") : t("trySearchFilter")}</p>
              {items.length > 0 && <button className="empty-reset-button" type="button" onClick={resetReportFilters}>{t("clearSearchFilters")}</button>}
              
            </div>
          ) : (
            <div className="item-grid">
              {filteredItems.map((item) => {
                const CategoryIcon = iconForCategory(item.category);
                const possibleMatch = strongestOppositeMatch(item, activeItems);
                const unclearTitle = isPlaceholderLikeTitle(item.title);
                      const displayTitle = unclearTitle ? t("needsClearName") : item.title;
                return (
                  <article className="item-card" key={item.id}>
                    <div className={item.item_type === "lost" ? "item-visual visual-lost" : "item-visual visual-found"}>
                      <span className={item.item_type === "lost" ? "type-pill type-lost" : "type-pill type-found"}>{item.item_type === "lost" ? t("lostItem") : t("foundItem")}</span>
                      {possibleMatch && <span className="match-score-pill"><Sparkles size={12} /> {t("strongMatch")} · {possibleMatch.matchScore}/100</span>}
                      {item.image_url && !unclearTitle && <img className="item-photo" src={item.image_url} alt={item.title} loading="lazy" onError={(event)=>{event.currentTarget.style.display="none";}}/>}
                      <CategoryIcon className="item-fallback-icon" size={48} strokeWidth={1.2} />
                      <span className="visual-corner">{categoryLabel(item.category, t)}</span>
                    </div>
                    <div className="item-content">
                      <div className="item-meta"><span><Clock3 size={13} /> {formatDateTime(item.occurred_at ?? item.created_at, locale, t("recently"))}</span><span className="meta-dot">·</span><span>{item.campus}</span></div>
                      <h3>{displayTitle}</h3>
                      {unclearTitle && <p className="report-quality-note">{t("placeholderReportNote")}</p>}
                      <p className="item-location"><MapPin size={14} /> {item.location}</p>
                      {item.description && <p className="item-description">{item.description}</p>}
                      {possibleMatch && <div className="possible-match-note">
                        <Sparkles size={15} />
                        <span><strong>{t("possibleMatchLabel")}:</strong> {possibleMatch.item_type === "lost" ? t("lostLabel") : t("foundLabel")} “{isPlaceholderLikeTitle(possibleMatch.title) ? t("needsClearName") : possibleMatch.title}” · {possibleMatch.matchScore}/100</span>
                        <button type="button" aria-label={`${t("seePossibleMatches")}: ${item.title}`} onClick={() => void showMatches(item)}>{t("compare")}</button>
                      </div>}
                      <div className="item-footer">
                        <span className="category-tag"><Tag size={12} /> {categoryLabel(item.category, t)}</span>
                        <button
                          className={savedItemIds.includes(item.id) ? "save-report-button is-saved" : "save-report-button"}
                          type="button"
                          aria-label={`${savedItemIds.includes(item.id) ? t("removeSaved") : t("saveReport")}: ${item.title}`}
                          aria-pressed={savedItemIds.includes(item.id)}
                          onClick={() => toggleSavedItem(item.id)}
                        ><Bookmark size={15} fill={savedItemIds.includes(item.id) ? "currentColor" : "none"} /> {savedItemIds.includes(item.id) ? t("saved") : t("save")}</button>
                        <button className="match-link" aria-label={`${t("seePossibleMatches")}: ${item.title}`} onClick={() => void showMatches(item)}><ArrowRight size={15} /> {possibleMatch ? t("compareMatch") : t("findPossibleMatches")}</button>
                        {isSupabaseConfigured && currentUser && item.owner_id !== currentUser.id && item.owner_id && (
                          <button className="match-link" type="button" onClick={() => openContact(item)}>{t("contactOwner")}</button>
                        )}
                      </div>
                      {currentUser?.id === item.owner_id && <button className="resolve-link" onClick={() => void resolveItem(item)}>{t("markResolved")}</button>}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          {!loading && hasMoreReports && <div className="load-more-wrap">
            <button className="button button-outline load-more-button" type="button" disabled={loadingMore} onClick={() => void loadItems(true)}>
              {loadingMore ? t("loadingMore") : t("loadMore")}
            </button>
            <span>{t("loadedReportsNote")}</span>
          </div>}
          <div className="found-report-cta">
            <div>
              <span className="eyebrow">{t("foundSomethingCta")}</span>
              <h3>{t("foundSomethingTitle")}</h3>
              <p>{t("foundSomethingDescription")}</p>
            </div>
            <button className="button button-primary" type="button" onClick={() => openReport("found")}>
              <Plus size={17} /> {t("reportFoundCta")} <ArrowRight size={17} />
            </button>
          </div>
        </section>

        <section className="community-promo">
          <div>
            <div className="eyebrow">{t("promoEyebrow")}</div>
            <h2>{t("promoTitle")}</h2>
            <p>{t("promoDescription")}</p>
          </div>
          <button className="button button-primary" onClick={() => document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" })}>{t("navSearch")} <ArrowRight size={17} /></button>
        </section>

        <section className="how-section" id="how-it-works">
          <div className="eyebrow">{t("howSectionEyebrow")}</div>
          <h2>{t("howSectionTitle")}</h2>
          <div className="how-grid">
            <div className="how-card"><span className="how-number">01</span><span className="how-icon"><UploadCloud size={22} /></span><h3>{t("postPhoto")}</h3><p>{t("postPhotoDescription")}</p></div>
            <div className="how-card"><span className="how-number">02</span><span className="how-icon"><Sparkles size={22} /></span><h3>{t("compareMatches")}</h3><p>{t("compareMatchesDescription")}</p></div>
            <div className="how-card"><span className="how-number">03</span><span className="how-icon"><BadgeCheck size={22} /></span><h3>{t("verifyReconnect")}</h3><p>{t("verifyReconnectDescription")}</p></div>
          </div>
        </section>

        <section className="community-overview" id="organizations" aria-labelledby="community-overview-title">
          <div className="community-overview-inner">
            <div className="community-overview-heading">
              <div>
                <span className="eyebrow"><Globe2 size={14} /> {t("communityBoardEyebrow")}</span>
                <h2 id="community-overview-title">{t("communityOverviewTitle")}</h2>
                <p>{t("communityOverviewDescription")}</p>
              </div>
              <div className="community-overview-count" aria-live="polite">
                <strong>{loading ? "—" : activeItems.length}</strong>
                <span>{loading ? t("loadingReportsShort") : activeItems.length === 1 ? t("activeReport") : t("activeReports")}</span>
              </div>
            </div>
            <div className="community-overview-stats">
              <div><span className="overview-stat-icon lost"><Search size={17} /></span><strong>{loading ? "—" : lostCount}</strong><span>{t("peopleLooking")}</span></div>
              <div><span className="overview-stat-icon found"><Check size={17} /></span><strong>{loading ? "—" : foundCount}</strong><span>{t("foundReportsCount")}</span></div>
              <div><span className="overview-stat-icon safe"><ShieldCheck size={17} /></span><strong>{t("private")}</strong><span>{t("contactProtected")}</span></div>
            </div>
            <div className="community-next-steps">
              <div className="next-step-card next-step-search">
                <span className="next-step-icon"><Search size={18} /></span>
                <span className="eyebrow">{t("startWithBoard")}</span>
                <h3>{t("findOtherSide")}</h3>
                <p>{t("compareBeforeContact")}</p>
                <button type="button" onClick={() => document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" })}>{t("browseReports")} <ArrowRight size={15} /></button>
              </div>
              <div className="next-step-card next-step-match">
                <span className="next-step-icon"><Sparkles size={18} /></span>
                <span className="eyebrow">{t("howMatchesWork")}</span>
                <h3>{t("leadNotVerdict")}</h3>
                <p>{t("confirmDetailsPrivately")}</p>
                <span className="next-step-footnote"><ShieldCheck size={14} /> {t("contactProtected")}</span>
              </div>
            </div>
            <div className="community-safety-note"><ShieldCheck size={20} /><p><strong>{t("meetSafely")}</strong> {t("safetyCopy")}</p></div>
          </div>
        </section>

        <section className="faq-section" aria-labelledby="faq-title">
          <div className="faq-intro">
            <span className="eyebrow">{t("goodToKnow")}</span>
            <h2 id="faq-title">{t("faqTitle")}</h2>
            <p>{t("faqIntro")}</p>
          </div>
          <div className="faq-list">
            <details><summary>{t("howReportLost")}</summary><p>{t("howReportLostAnswer")}</p></details>
            <details><summary>{t("howMatchesRanked")}</summary><p>{t("howMatchesRankedAnswer")}</p></details>
            <details><summary>{t("canReportFound")}</summary><p>{t("canReportFoundAnswer")}</p></details>
            <details><summary>{t("isMatchProof")}</summary><p>{t("isMatchProofAnswer")}</p></details>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="footer-main">
          <div className="footer-brand-column">
            <a className="brand" href="#discover" aria-label={t("home")}><span className="brand-mark"><MapPin size={20} fill="currentColor" /></span><span className="brand-word">FindIt <span className="brand-ai">AI</span></span></a>
            <p>{t("footerDescription")}</p>
            <span className="footer-status"><span className="live-dot" /> {t("communityPlatform")}</span>
          </div>
          <div className="footer-column"><strong>{t("forIndividuals")}</strong><a href="#community-board">{t("navSearch")}</a><button onClick={() => openReport("lost")}>{t("reportLostItem")}</button><button onClick={() => openReport("found")}>{t("reportFoundItem")}</button><a href="#how-it-works">{t("navHow")}</a></div>
          <div className="footer-column"><strong>{t("forOrganizations")}</strong><a href="#organizations">{t("campusSolutions")}</a><a href="#organizations">{t("eventsVenues")}</a><a href="#organizations">{t("partnerships")}</a></div>
          <div className="footer-column"><strong>FindIt AI</strong><a href="#discover">{t("aboutPlatform")}</a><a href="#faq-title">{t("helpFaqs")}</a><a href="#discover">{t("privacyFirst")}</a></div>
        </div>
        <div className="footer-bottom"><span>© {new Date().getFullYear()} FindIt AI. {t("footerCopyright")}</span><span>{t("footerSlogan")}</span></div>
      </footer>

      {showAuth && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowAuth(false); }}>
          <section ref={authDialogRef} className="modal auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
            <div className="modal-header">
              <div>
  <div className="eyebrow">
    <ShieldCheck size={13} /> {isSupabaseConfigured ? t("secureAccount") : t("localDemoProfile")}
  </div>

  <h2 id="auth-title">
    {authMode === "login"
      ? t("authLoginTitle")
      : isSupabaseConfigured ? t("authRegisterTitle") : t("authDemoTitle")}
  </h2>

  <p>
    {isSupabaseConfigured
      ? t("authCloudDescription")
      : t("authDemoDescription")}
  </p>
</div>
            </div>
            {authError && <div className="alert alert-error" role="alert">{translateMessage(language, authError)}</div>}
            <form className="report-form auth-form" onSubmit={submitAuth}>
              {authMode === "register" && (
  <label className="field-label">{t("chooseCountry")}
    <select value={authCountry} onChange={(event) => setAuthCountry(event.target.value)}>
      {countryOptions.map(([name, flag]) => name !== "All countries" && <option key={name} value={name}>{flag}  {formatCountry(language, name)}</option>)}
    </select>
  </label>
)}
<label className="field-label">
  {t("email")}
  <input
    type="email"
    required
    autoComplete="email"
    value={authEmail}
    onChange={(event) => setAuthEmail(event.target.value)}
    placeholder="name@university.edu"
  />
</label>
              {isSupabaseConfigured ? (
                <label className="field-label">{t("password")}
                  <input
                    type="password"
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete={authMode === "login" ? "current-password" : "new-password"}
                    value={authPassword}
                    onChange={(event) => setAuthPassword(event.target.value)}
                    placeholder={t("passwordHint")}
                  />
                </label>
              ) : (
                <p className="privacy-note">{t("demoOnly")}</p>
              )}
              <button className="button button-primary submit-button" type="submit" disabled={authBusy}>{authBusy ? t("wait") : authMode === "login" ? t("signIn") : t("createAccount")} <ArrowRight size={17} /></button>
            </form>
            <p className="auth-switch">{authMode === "login" ? t("newToFindIt") : t("alreadyHaveAccount")} <button onClick={() => { setAuthMode(authMode === "login" ? "register" : "login"); setAuthError(""); }}>{authMode === "login" ? t("switchToRegister") : t("signIn")}</button></p>
          </section>
        </div>
      )}

      {showReport && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowReport(false); }}>
          <section ref={reportDialogRef} className="modal report-modal" role="dialog" aria-modal="true" aria-labelledby="report-title">
            <div className="modal-header">
              <div><div className="eyebrow">{t("reportModalEyebrow")}</div><h2 id="report-title">{t("createReport")}</h2><p>{t("reportPrompt")}</p></div>
              <button className="icon-button" type="button" onClick={() => setShowReport(false)} aria-label={t("closeDialog")}><X size={20} /></button>
            </div>
            <div className="type-switch">
              <button className={reportType === "lost" ? "type-option active-lost" : "type-option"} type="button" onClick={() => setReportType("lost")}><Search size={16} /> {t("lostToggle")}</button>
              <button className={reportType === "found" ? "type-option active-found" : "type-option"} type="button" onClick={() => setReportType("found")}><Check size={16} /> {t("foundToggle")}</button>
            </div>
            <form onSubmit={submitReport} className="report-form">
              {error && <div className="alert alert-error" role="alert">{translateMessage(language, error)}</div>}
              <label className="field-label">{t("itemName")}<input required minLength={2} maxLength={120} value={form.title} onChange={(event) => updateForm("title", event.target.value)} placeholder={t("itemExample")} /><span className="field-hint">{t("titleHint")}</span></label>
              <div className="form-row">
                <label className="field-label">{t("category")}<select value={form.category} onChange={(event) => updateForm("category", event.target.value)}>{["Electronics", "Accessories", "Documents", "Books", "Clothing", "Personal item", "Other"].map((value) => <option key={value} value={value}>{categoryLabel(value, t)}</option>)}</select><ChevronDown className="select-chevron" size={15} /></label>
                <label className="field-label">{t("campus")}<input required minLength={2} maxLength={120} value={form.campus} onChange={(event) => updateForm("campus", event.target.value)} /></label>
              </div>
              <label className="field-label event-date-field">
                <span>{reportType === "lost" ? t("dateLost") : t("dateFound")}</span>
                <input
                  type="date"
                  required
                  max={toLocalDateTimeInput().slice(0, 10)}
                  value={form.occurred_at.slice(0, 10)}
                  onChange={(event) => updateForm("occurred_at", event.target.value ? `${event.target.value}T${form.occurred_at.slice(11, 16) || "12:00"}` : form.occurred_at)}
                  aria-label={reportType === "lost" ? t("dateLost") : t("dateFound")}
                />
              </label>
              <div className="field-label"><span>{t("locationQuestion").replace("{action}", reportType === "lost" ? t("lastSeen") : t("foundAt"))} <span className="required-label">{t("chooseOnMap")}</span></span><GoogleMapPicker country={country} language={language} value={selectedLocation} onChange={setSelectedLocation} /></div>
              <label className="field-label">{t("details")} <span className="optional-label">{t("optional")}</span><textarea maxLength={1000} rows={3} value={form.description} onChange={(event) => updateForm("description", event.target.value)} placeholder={t("detailPlaceholder")} /></label>
              <label className="field-label">{t("photo")} <span className="required-label">{t("required")}</span>
                <span className="upload-box">
                  {previewUrl ? <img src={previewUrl} alt={t("imagePreview")} className="upload-preview" /> : <span className="upload-placeholder"><UploadCloud size={25} /><strong>{t("chooseImage")}</strong><small>{t("imageLimits")}</small></span>}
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
              <p className="privacy-note"><ShieldCheck size={15} /> {isSupabaseConfigured ? t("photoCloud") : t("photoLocal")} {t("photoPrivacy")}</p>
              {!currentUser && <p className="map-status map-error" role="status">{t("signInBeforeReport")}</p>}
              <button className="button button-primary submit-button" type="submit" disabled={submitting}>{submitting ? t("submitting") : t("submitReport")} <ArrowRight size={17} /></button>
            </form>
          </section>
        </div>
      )}

      {matchesFor && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setMatchesFor(null); }}>
          <section ref={matchesDialogRef} className="modal matches-modal" role="dialog" aria-modal="true" aria-hidden={Boolean(contactItem) || undefined} aria-labelledby="matches-title">
            
<div className="modal-header">
  <div>
    <div className="eyebrow">
      <Search size={13} /> {t("matchingType")}
    </div>

    <h2 id="matches-title">{t("possibleMatches")}</h2>

    <p>
      {t(matchesFor.item_type === "lost" ? "matchesForLost" : "matchesForFound").replace("{title}", matchesFor.title)}
    </p>
  </div>

  <button
    className="icon-button"
    onClick={() => setMatchesFor(null)}
    aria-label={t("closeDialog")}
  >
    <X size={20} />
  </button>
</div>

{matches.length === 0 ? (
  <div className="empty-state compact">
    <span className="empty-icon">
      <Search size={24} />
    </span>
    <strong>{t("noStrongMatches")}</strong>
    <p>
      {t("addMoreDetails")}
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
            {match.item_type === "lost" ? t("lostLabel") : t("foundLabel")} · {categoryLabel(match.category, t)}
          </span>

          <small>
            <MapPin size={12} />
            {match.campus} · {match.location}
          </small>

          <small>
            {match.matchReasons.map((reason) => translateMatchReason(language, reason)).join(" · ")}
          </small>
        </div>

        <div className="similarity">
          <strong>{match.matchScore}/100</strong>
          <span>{t("matchPoints")}</span>
          {match.owner_id !== currentUser?.id && <button className="match-link" type="button" onClick={() => openContact(match)}>{t("contactOwner")}</button>}
        </div>
      </div>
    ))}
  </div>
)}

<p className="match-disclaimer">
  <ShieldCheck size={15} />
  {t("matchDisclaimer")}
</p>

          </section>
        </div>
      )}
      {contactItem && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setContactItem(null); }}>
          <section ref={contactDialogRef} className="modal report-modal" role="dialog" aria-modal="true" aria-labelledby="contact-title">
            <div className="modal-header">
              <div><div className="eyebrow">{t("contactEyebrow")}</div><h2 id="contact-title">{t("contactTitle")}</h2><p>{contactItem.title} · {contactItem.campus}</p></div>
              <button className="icon-button" type="button" onClick={() => setContactItem(null)} aria-label={t("closeDialog")}><X size={20}/></button>
            </div>
            <form className="report-form" onSubmit={sendContactRequest}>
              <label className="field-label">{t("yourMessage")}
                <textarea minLength={10} maxLength={1200} required rows={5} value={contactMessage} onChange={(event) => setContactMessage(event.target.value)} placeholder={t("contactPlaceholder")} />
              </label>
              <p className="privacy-note"><ShieldCheck size={15}/> {t("contactPrivacy")}</p>
              <button className="button button-primary submit-button" type="submit" disabled={contactBusy}>{contactBusy ? t("sending") : t("sendPrivateRequest")} <ArrowRight size={17}/></button>
            </form>
          </section>
        </div>
      )}

      {showInbox && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowInbox(false); }}>
          <section ref={inboxDialogRef} className="modal matches-modal" role="dialog" aria-modal="true" aria-labelledby="inbox-title">
            <div className="modal-header">
              <div><div className="eyebrow">{t("privateMessages")}</div><h2 id="inbox-title">{t("inboxTitle")}</h2><p>{t("inboxDescription")}</p></div>
              <div className="row" style={{ gap: "8px" }}>
                <button className="button button-outline button-small" type="button" onClick={() => {
                  if (backendSession && currentUser) {
                    void listContactRequests(currentUser.id, backendSession.access_token).then(setContactRequests).catch((err) => setError(err instanceof Error ? err.message : "Could not refresh inbox."));
                  }
                }}>{t("refreshInbox")}</button>
                <button className="icon-button" type="button" onClick={() => setShowInbox(false)} aria-label={t("closeDialog")}><X size={20}/></button>
              </div>
            </div>
            {contactRequests.length === 0 ? (
              <div className="empty-state compact"><strong>{t("noContactRequests")}</strong><p>{t("inboxEmptyHint")}</p></div>
            ) : (
              <div className="match-results">
                {contactRequests.map((request) => {
                  const received = request.owner_id === currentUser?.id;
                  const relatedItem = items.find((item) => item.id === request.item_id);
                  const statusLabel = request.status === "pending" ? t("pending") : request.status === "accepted" ? t("accepted") : t("declined");
                  return (
                    <article className="match-result" key={request.id}>
                      <div className="match-result-info">
                        <strong>{received ? t("incomingRequest") : t("sentRequest")}{relatedItem ? `: ${relatedItem.title}` : ""}</strong>
                        <span>{statusLabel} · {new Date(request.created_at).toLocaleString(locale)}</span>
                        <p>{request.message}</p>
                        {request.owner_reply && <small>{t("ownerReply")}: {request.owner_reply}</small>}
                        {received && request.status === "pending" && (
                          <div className="form-row">
                            <button className="button button-primary button-small" type="button" disabled={contactBusy} onClick={() => void updateContactRequest(request, "accepted")}>{t("accept")}</button>
                            <button className="button button-outline button-small" type="button" disabled={contactBusy} onClick={() => void updateContactRequest(request, "declined")}>{t("decline")}</button>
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
import { useEffect, useMemo, useState, type FormEvent } from "react";
import GoogleMapPicker from "./components/GoogleMapPicker";
import DateRangePicker, { type DateRangeValue } from "./components/DateRangePicker";
import {
  isPlaceholderLikeTitle,
  MINIMUM_MATCH_SUGGESTION_SCORE,
  normalizeSearchText,
  scorePotentialMatch,
  strongestOppositeMatch,
  type ScoredMatch
} from "./lib/matching";
import {
  formatCountry,
  LANGUAGES,
  localeFor,
  translate,
  translateMessage,
  translateMatchReason,
  type LanguageCode,
  type TranslationKey,
} from "./lib/i18n";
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
  Mail,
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

const countryOptions = [
  ["South Korea", "🇰🇷"], ["United States", "🇺🇸"], ["United Kingdom", "🇬🇧"], ["Uzbekistan", "🇺🇿"],
  ["Japan", "🇯🇵"], ["Canada", "🇨🇦"], ["Australia", "🇦🇺"], ["Germany", "🇩🇪"], ["France", "🇫🇷"],
  ["Italy", "🇮🇹"], ["Spain", "🇪🇸"], ["Netherlands", "🇳🇱"], ["Switzerland", "🇨🇭"], ["Sweden", "🇸🇪"],
  ["Norway", "🇳🇴"], ["Singapore", "🇸🇬"], ["Malaysia", "🇲🇾"], ["Türkiye", "🇹🇷"],
  ["United Arab Emirates", "🇦🇪"], ["India", "🇮🇳"], ["China", "🇨🇳"], ["Brazil", "🇧🇷"], ["Mexico", "🇲🇽"],
  ["New Zealand", "🇳🇿"], ["All countries", "🌐"],
] as const;

const quickSearchClues = [["clueWallet", "Wallet"], ["cluePhone", "Phone"], ["clueKeys", "Keys"], ["clueStudentId", "Student ID"]] as const;

function iconForCategory(category: string) {
  const key = category.toLowerCase();
  const match = Object.entries(categoryIcons).find(([name]) => key.includes(name));
  return match?.[1] ?? Package;
}

function categoryLabel(category: string, t: (key: TranslationKey) => string) {
  const categoryKeys: Record<string, TranslationKey> = {
    electronics: "electronics",
    accessories: "accessories",
    documents: "documents",
    books: "books",
    clothing: "clothing",
    "personal item": "personalItem",
    "personal items": "personalItems",
    keys: "keys",
    other: "other",
  };
  return categoryKeys[category.trim().toLowerCase()]
    ? t(categoryKeys[category.trim().toLowerCase()])
    : category;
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

function formatDateTime(value: string, locale: string, fallback: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return fallback;
  return new Intl.DateTimeFormat(locale, {
    month: "short", day: "numeric", hour: "numeric", minute: "2-digit"
  }).format(date);
}

function itemTimestamp(item: Item) {
  const timestamp = Date.parse(item.occurred_at ?? item.created_at);
  return Number.isFinite(timestamp) ? timestamp : 0;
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
  const [language, setLanguage] = useState<LanguageCode>(() => {
    const savedLanguage = localStorage.getItem("findit_language");
    return LANGUAGES.some((entry) => entry.code === savedLanguage)
      ? savedLanguage as LanguageCode
      : "en";
  });
  const t = (key: TranslationKey) => translate(language, key);
  const locale = localeFor(language);
  useEffect(() => {
    localStorage.setItem("findit_language", language);
    document.documentElement.lang = language;
    document.title = translate(language, "pageTitle");
    document.querySelector('meta[name="description"]')?.setAttribute("content", translate(language, "pageDescription"));
  }, [language]);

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
  () => items.filter((item) => item.status === "active" && !isPlaceholderLikeTitle(item.title)),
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
  const canonicalClue = quickSearchClues.find(([key]) => normalizeSearchText(translate(language, key)) === term)?.[1];
  const queryTerm = canonicalClue ? normalizeSearchText(canonicalClue) : term;
  const searchTerms = canonicalClue ? [term, queryTerm] : [term];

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
        categoryLabel(item.category, (key) => translate(language, key)),
        item.campus,
        item.country ?? "",
        formatCountry(language, item.country ?? "South Korea"),
        item.location,
        item.description
      ].some((value) =>
        searchTerms.some((query) => normalizeSearchText(value).includes(query))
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
    const displayCategory = normalizeSearchText(categoryLabel(item.category, (key) => translate(language, key)));
    const displayCountry = normalizeSearchText(formatCountry(language, item.country ?? "South Korea"));
    if (title === queryTerm) return 5;
    if (title.startsWith(queryTerm)) return 4;
    if (title.includes(queryTerm)) return 3;
    if (category.includes(queryTerm) || displayCategory.includes(term)) return 2;
    if (location.includes(queryTerm) || normalizeSearchText(item.campus).includes(queryTerm) || displayCountry.includes(term)) return 1;
    if (normalizeSearchText(item.description).includes(queryTerm)) return 0.5;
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
}, [activeItems, filter, categoryFilter, country, search, language, pickedRange, sortOrder, showSavedOnly, savedItemIds]);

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
  if (isPlaceholderLikeTitle(form.title)) {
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
      .map((candidate) => scorePotentialMatch(item, candidate))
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
    setContactMessage(t("contactMessageDefault").replace("{title}", item.title));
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
        if (!backendSession) throw new Error("Your session expired. Please sign in again.");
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
    <div className="app-shell" lang={language}>
      <a className="skip-link" href="#main-content">{t("skipToContent")}</a>
      <header className="topbar is-visible">
        <a className="brand" href="#discover" aria-label={t("home")}>
          <span className="brand-mark"><MapPin size={22} fill="currentColor" strokeWidth={2.5} /></span>
          <span className="brand-word">FindIt <span className="brand-ai">AI</span></span>
        </a>
        <nav className="top-nav" aria-label={t("mainNavigation")}>
          <a className="nav-active" href="#discover">{t("navSearch")}</a>
          <a href="#how-it-works">{t("navHow")}</a>
          <a href="#organizations">{t("navOrganizations")}</a>
        </nav>
        <div className="topbar-right">
          <label className="language-switcher">
            <Globe2 size={15} aria-hidden="true" />
            <span className="sr-only">{t("language")}</span>
            <select value={language} aria-label={t("language")} onChange={(event) => setLanguage(event.target.value as LanguageCode)}>
              {LANGUAGES.map((entry) => <option key={entry.code} value={entry.code}>{entry.label}</option>)}
            </select>
          </label>
          <button className="country-nav" type="button" aria-label={`${t("changeCountry")}: ${formatCountry(language, country)}`} title={t("changeCountry")} onClick={() => { const selector = document.getElementById("country-select"); selector?.scrollIntoView({ behavior: "smooth", block: "center" }); selector?.focus(); }}><Globe2 size={17} /> <span>{country === "All countries" ? t("everywhere") : formatCountry(language, country)}</span> <ChevronDown size={14} /></button>
          <button className="help-nav" type="button" aria-label={t("help")} onClick={() => document.getElementById("faq-title")?.scrollIntoView({ behavior: "smooth" })}><CircleHelp size={18} /> <span>{t("help")}</span></button>
          {isSupabaseConfigured && currentUser && <button className="button button-outline button-small inbox-nav-button" type="button" aria-label={t("inbox")} onClick={() => setShowInbox(true)}><Mail size={15} /><span>{t("inbox")} {contactRequests.filter((request) => request.owner_id === currentUser.id && request.status === "pending").length > 0 ? `(${contactRequests.filter((request) => request.owner_id === currentUser.id && request.status === "pending").length})` : ""}</span></button>}
          {currentUser ? (
            <div className="account-actions">
              <span className="account-email">{currentUser.email}</span>
              <button className="icon-button signout-button" type="button" onClick={signOut} aria-label={t("signOut")} title={t("signOut")}><LogOut size={16} /></button>
            </div>
          ) : (
            <button className="button button-outline button-small" type="button" onClick={() => { setAuthError(""); setAuthMode("login"); setShowAuth(true); }}>{t("signIn")}</button>
          )}
          <button className="button button-dark button-small report-nav-button" type="button" aria-label={t("reportItem")} onClick={() => openReport("lost")}>
            <Plus size={16} /> <span>{t("reportItem")}</span>
          </button>
        </div>
      </header>

      <main id="main-content">
        <section className="hero" id="discover">
          <div className="hero-copy">
            <div className="eyebrow"><Sparkles size={14} /> {t("heroEyebrow")}</div>
            <h1>{t("heroTitleOne")}<br /><span>{t("heroTitleTwo")}</span></h1>
            <p className="hero-description">
              {isSupabaseConfigured
                ? t("heroDescCloud")
                : t("heroDescDemo")}
            </p>
            <div className="hero-search">
              <label className="hero-country"><Globe2 size={18} /><select id="country-select" value={country} onChange={(event) => setCountry(event.target.value)} aria-label={t("chooseCountry")}>
                {countryOptions.map(([name, flag]) => <option key={name} value={name}>{flag}  {formatCountry(language, name)}</option>)}
              </select><ChevronDown size={14} /></label>
              <label className="hero-query"><Search size={19} />
              <input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") { setFilter("found"); setShowResultsFilters(true); document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" }); } }}
                placeholder={t("heroSearchPlaceholder")}
                aria-label={t("searchLostAndFound")}
              /></label>
              <button className="hero-search-submit" type="button" aria-label={t("search")} onClick={() => { setFilter("found"); setShowResultsFilters(true); document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" }); }}><Search size={21} /></button>
            </div>
            <div className="hero-actions hero-search-prompt">
              <span><Search size={15} /> {t("searchFoundFirst")}</span>
              <button className="button button-primary" type="button" onClick={() => { setFilter("found"); setShowResultsFilters(true); document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" }); }}>
                {t("browseRecentFinds")} <ArrowUpRight size={17} />
              </button>
            </div>
          <div className="hero-quick-links">
              <span>{t("pickClue")}</span>
              {quickSearchClues.map(([key, term]) => (
                <button key={term} type="button" onClick={() => { setSearch(t(key)); setFilter("found"); setShowResultsFilters(true); document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" }); }}>{t(key)}</button>
              ))}
            </div>
            <div className="trust-line"><ShieldCheck size={16} /> {isSupabaseConfigured ? t("trustShared") : t("trustDemo")}</div>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="hero-match-grid" />
            <div className="hero-visual-label"><span className="live-dot" /> {t("matchStarts")}</div>
            <article className="hero-item-card hero-item-lost">
              <span className="hero-card-icon"><Wallet size={20} /></span>
              <span className="hero-card-label">{t("lostReport")}</span>
              <strong>{t("heroMockLostItem")}</strong>
              <small><MapPin size={13} /> {t("heroMockCampusLibrary")} · {t("heroMockTimeOne")}</small>
            </article>
            <div className="hero-match-connector"><span><Sparkles size={16} /> {t("matchSignal")}</span><strong>84 <small>/ 100</small></strong><i /></div>
            <article className="hero-item-card hero-item-found">
              <span className="hero-card-icon"><BadgeCheck size={20} /></span>
              <span className="hero-card-label">{t("foundReport")}</span>
              <strong>{t("heroMockFoundItem")}</strong>
              <small><MapPin size={13} /> {t("heroMockMainLibrary")} · {t("heroMockTimeTwo")}</small>
            </article>
            <div className="hero-visual-footnote"><ShieldCheck size={15} /> {t("matchFootnote")}</div>
          </div>
        </section>

        <section className="partners-section" aria-label={t("partnersTitle")}>
          <h2 className="partner-intro">{t("partnersTitle")}</h2>
          <p className="partners-subtitle">{t("partnersSubtitle")}</p>
          <div className="partners-marquee">
            <div className="partners-track">
              <div className="partners-group">
                <span className="partner-logo partner-gachon"><span className="partner-symbol">C</span> {t("campusCommunities")}</span>
                <span className="partner-logo"><Building2 size={24}/> {t("campusLife")}</span>
                <span className="partner-logo"><GraduationCap size={25}/> {t("studentServices")}</span>
                <span className="partner-logo"><BookOpen size={24}/> {t("universityLibrary")}</span>
                <span className="partner-logo"><Bus size={25}/> {t("campusTransit")}</span>
                <span className="partner-logo"><ShieldCheck size={24}/> {t("campusSecurity")}</span>
              </div>
              <div className="partners-group" aria-hidden="true">
                <span className="partner-logo partner-gachon"><span className="partner-symbol">C</span> {t("campusCommunities")}</span>
                <span className="partner-logo"><Building2 size={24}/> {t("campusLife")}</span>
                <span className="partner-logo"><GraduationCap size={25}/> {t("studentServices")}</span>
                <span className="partner-logo"><BookOpen size={24}/> {t("universityLibrary")}</span>
                <span className="partner-logo"><Bus size={25}/> {t("campusTransit")}</span>
                <span className="partner-logo"><ShieldCheck size={24}/> {t("campusSecurity")}</span>
              </div>
            </div>
          </div>
        </section>

        <section className="proof-band" aria-label={t("productValueLabel")}>
          <div className="proof-copy">
            <div className="eyebrow">{t("proofEyebrow")}</div>
            <h2>{t("proofTitle")}</h2>
            <p>{t("proofDescription")}</p>
          </div>
          <div className="proof-points review-quote">
            <strong>{t("safeHandover")}</strong>
            <span>{t("productPrinciples")}</span>
          </div>
        </section>

        <section className="stats-row" aria-label={t("reportStatisticsLabel")}>
          <div className="stat-block"><span className="stat-icon stat-purple"><Package size={18} /></span><div><strong>{activeItems.length}</strong><span>{t("activeReports")}</span></div></div>
          <div className="stat-block"><span className="stat-icon stat-orange"><Search size={18} /></span><div><strong>{lostCount}</strong><span>{t("itemsLost")}</span></div></div>
          <div className="stat-block"><span className="stat-icon stat-green"><Check size={18} /></span><div><strong>{foundCount}</strong><span>{t("itemsFound")}</span></div></div>
        </section>

        <section className="list-section" id="community-board">
          {showResultsFilters && (
            <div className="results-searchbar" aria-label={t("filterReports")}>
              <label className="results-country"><Globe2 size={17} /><select value={country} onChange={(event) => setCountry(event.target.value)} aria-label={t("chooseCountry")}>
                {countryOptions.map(([name, flag]) => <option key={name} value={name}>{flag}  {formatCountry(language, name)}</option>)}
              </select><ChevronDown size={14} /></label>
              <label className="results-location"><Search size={17} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("searchItemsPlaces")} aria-label={t("searchLostAndFound")} /></label>
              <div className="results-date"><DateRangePicker value={pickedRange} onChange={setPickedRange} language={language} /></div>
              <button className="results-search-button" type="button" onClick={() => document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" })} aria-label={t("search")}><Search size={19} /></button>
            </div>
          )}
          <div className="section-heading">
            <div>
              <div className="eyebrow">{t("boardEyebrow")}</div>
              <h2>{filter === "lost" ? t("boardTitleLost") : filter === "all" ? t("boardTitleAll") : t("boardTitleFound")}</h2>
              <p>{isSupabaseConfigured ? t("boardDescCloud") : t("boardDescDemo")}</p>
            </div>
            
          </div>

          <div className="toolbar">
            <div className="filter-tabs" role="tablist" aria-label={t("filterReports")}>
              {(["all", "lost", "found"] as const).map((value) => (
                <button
                  key={value}
                  className={filter === value ? "filter-tab selected" : "filter-tab"}
                  onClick={() => setFilter(value)}
                  role="tab"
                  aria-selected={filter === value}
                >
                  {value === "all" ? t("allReports") : value === "lost" ? t("lostItems") : t("foundItems")}
                </button>
              ))}
            </div>
            <label className="search-box">
              <Search size={17} />
              <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={t("searchItemsPlaces")} aria-label={t("searchLostAndFound")} />
              <span className="search-shortcut"><Filter size={13} /></span>
            </label>
            <label className="category-control">{t("category")}
              <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} aria-label={t("category")}>
                <option value="all">{t("allCategories")}</option>
                {categories.map((category) => <option key={category} value={category}>{categoryLabel(category, t)}</option>)}
              </select>
            </label>
            <button className="refresh-reports-button" type="button" onClick={() => void loadItems()} disabled={loading} aria-label={t("refresh")}>
              <RefreshCw size={15} className={loading ? "refresh-icon spinning" : "refresh-icon"} />
              <span>{loading ? t("refreshing") : t("refresh")}</span>
            </button>
          </div>

          <div className="results-summary" aria-live="polite">
            <span>{loading ? t("loadingReports") : t("showingSummary").replace("{visible}", String(filteredItems.length)).replace("{total}", String(activeItems.length))}{!loading && hasMoreReports ? ` · ${t("moreReportsAvailable")}` : ""}</span>
            <div className="results-summary-actions">
              <button
                className={showSavedOnly ? "saved-filter-button active" : "saved-filter-button"}
                type="button"
                aria-pressed={showSavedOnly}
                onClick={() => setShowSavedOnly((current) => !current)}
              ><Bookmark size={15} /> {t("savedReports")} <span>{savedItemIds.length}</span></button>
              <label className="sort-control">{t("sortBy")}
                <select value={sortOrder} onChange={(event) => setSortOrder(event.target.value as "newest" | "oldest" | "relevance")} aria-label={t("sortBy")}>
                  <option value="newest">{t("newestFirst")}</option>
                  <option value="oldest">{t("oldestFirst")}</option>
                  <option value="relevance" disabled={!search.trim()}>{t("bestMatch")}</option>
                </select>
              </label>
              {(search || filter !== "found" || categoryFilter !== "all" || country !== "South Korea" || pickedRange.from || pickedRange.to || showSavedOnly) && (
                <button className="clear-filters-button" type="button" onClick={resetReportFilters}>{t("resetFilters")}</button>
              )}
            </div>
          </div>

          {error && <div className="alert alert-error" role="alert"><span>{translateMessage(language, error)}</span><div className="alert-actions"><button type="button" onClick={() => void loadItems()} disabled={loading}>{t("tryAgain")}</button><button type="button" onClick={() => setError("")} aria-label={t("dismissError")}><X size={16} /></button></div></div>}
          {notice && <div className="alert alert-success" role="status">{translateMessage(language, notice)}<button onClick={() => setNotice("")} aria-label={t("dismissMessage")}><X size={16} /></button></div>}

          {loading ? (
            <div className="empty-state"><div className="loader" /><strong>{t("loadingCampus")}</strong></div>
          ) : filteredItems.length === 0 ? (
            <div className="empty-state">
              <span className="empty-icon"><Compass size={26} /></span>
              <strong>{items.length === 0 ? t("boardReady") : t("noReports")}</strong>
              <p>{items.length === 0 ? t("firstPost") : t("trySearchFilter")}</p>
              {items.length > 0 && <button className="empty-reset-button" type="button" onClick={resetReportFilters}>{t("clearSearchFilters")}</button>}
              
            </div>
          ) : (
            <div className="item-grid">
              {filteredItems.map((item) => {
                const CategoryIcon = iconForCategory(item.category);
                const possibleMatch = strongestOppositeMatch(item, activeItems);
                const unclearTitle = isPlaceholderLikeTitle(item.title);
                      const displayTitle = unclearTitle ? t("needsClearName") : item.title;
                return (
                  <article className="item-card" key={item.id}>
                    <div className={item.item_type === "lost" ? "item-visual visual-lost" : "item-visual visual-found"}>
                      <span className={item.item_type === "lost" ? "type-pill type-lost" : "type-pill type-found"}>{item.item_type === "lost" ? t("lostItem") : t("foundItem")}</span>
                      {possibleMatch && <span className="match-score-pill"><Sparkles size={12} /> {t("strongMatch")} · {possibleMatch.matchScore}/100</span>}
                      {item.image_url && !unclearTitle && <img className="item-photo" src={item.image_url} alt={item.title} loading="lazy" onError={(event)=>{event.currentTarget.style.display="none";}}/>}
                      <CategoryIcon className="item-fallback-icon" size={48} strokeWidth={1.2} />
                      <span className="visual-corner">{categoryLabel(item.category, t)}</span>
                    </div>
                    <div className="item-content">
                      <div className="item-meta"><span><Clock3 size={13} /> {formatDateTime(item.occurred_at ?? item.created_at, locale, t("recently"))}</span><span className="meta-dot">·</span><span>{item.campus}</span></div>
                      <h3>{displayTitle}</h3>
                      {unclearTitle && <p className="report-quality-note">{t("placeholderReportNote")}</p>}
                      <p className="item-location"><MapPin size={14} /> {item.location}</p>
                      {item.description && <p className="item-description">{item.description}</p>}
                      {possibleMatch && <div className="possible-match-note">
                        <Sparkles size={15} />
                        <span><strong>{t("possibleMatchLabel")}:</strong> {possibleMatch.item_type === "lost" ? t("lostLabel") : t("foundLabel")} “{isPlaceholderLikeTitle(possibleMatch.title) ? t("needsClearName") : possibleMatch.title}” · {possibleMatch.matchScore}/100</span>
                        <button type="button" aria-label={`${t("seePossibleMatches")}: ${item.title}`} onClick={() => void showMatches(item)}>{t("compare")}</button>
                      </div>}
                      <div className="item-footer">
                        <span className="category-tag"><Tag size={12} /> {categoryLabel(item.category, t)}</span>
                        <button
                          className={savedItemIds.includes(item.id) ? "save-report-button is-saved" : "save-report-button"}
                          type="button"
                          aria-label={`${savedItemIds.includes(item.id) ? t("removeSaved") : t("saveReport")}: ${item.title}`}
                          aria-pressed={savedItemIds.includes(item.id)}
                          onClick={() => toggleSavedItem(item.id)}
                        ><Bookmark size={15} fill={savedItemIds.includes(item.id) ? "currentColor" : "none"} /> {savedItemIds.includes(item.id) ? t("saved") : t("save")}</button>
                        <button className="match-link" aria-label={`${t("seePossibleMatches")}: ${item.title}`} onClick={() => void showMatches(item)}><ArrowRight size={15} /> {possibleMatch ? t("compareMatch") : t("findPossibleMatches")}</button>
                        {isSupabaseConfigured && currentUser && item.owner_id !== currentUser.id && item.owner_id && (
                          <button className="match-link" type="button" onClick={() => openContact(item)}>{t("contactOwner")}</button>
                        )}
                      </div>
                      {currentUser?.id === item.owner_id && <button className="resolve-link" onClick={() => void resolveItem(item)}>{t("markResolved")}</button>}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
          {!loading && hasMoreReports && <div className="load-more-wrap">
            <button className="button button-outline load-more-button" type="button" disabled={loadingMore} onClick={() => void loadItems(true)}>
              {loadingMore ? t("loadingMore") : t("loadMore")}
            </button>
            <span>{t("loadedReportsNote")}</span>
          </div>}
          <div className="found-report-cta">
            <div>
              <span className="eyebrow">{t("foundSomethingCta")}</span>
              <h3>{t("foundSomethingTitle")}</h3>
              <p>{t("foundSomethingDescription")}</p>
            </div>
            <button className="button button-primary" type="button" onClick={() => openReport("found")}>
              <Plus size={17} /> {t("reportFoundCta")} <ArrowRight size={17} />
            </button>
          </div>
        </section>

        <section className="community-promo">
          <div>
            <div className="eyebrow">{t("promoEyebrow")}</div>
            <h2>{t("promoTitle")}</h2>
            <p>{t("promoDescription")}</p>
          </div>
          <button className="button button-primary" onClick={() => document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" })}>{t("navSearch")} <ArrowRight size={17} /></button>
        </section>

        <section className="how-section" id="how-it-works">
          <div className="eyebrow">{t("howSectionEyebrow")}</div>
          <h2>{t("howSectionTitle")}</h2>
          <div className="how-grid">
            <div className="how-card"><span className="how-number">01</span><span className="how-icon"><UploadCloud size={22} /></span><h3>{t("postPhoto")}</h3><p>{t("postPhotoDescription")}</p></div>
            <div className="how-card"><span className="how-number">02</span><span className="how-icon"><Sparkles size={22} /></span><h3>{t("compareMatches")}</h3><p>{t("compareMatchesDescription")}</p></div>
            <div className="how-card"><span className="how-number">03</span><span className="how-icon"><BadgeCheck size={22} /></span><h3>{t("verifyReconnect")}</h3><p>{t("verifyReconnectDescription")}</p></div>
          </div>
        </section>

        <section className="community-overview" id="organizations" aria-labelledby="community-overview-title">
          <div className="community-overview-inner">
            <div className="community-overview-heading">
              <div>
                <span className="eyebrow"><Globe2 size={14} /> {t("communityBoardEyebrow")}</span>
                <h2 id="community-overview-title">{t("communityOverviewTitle")}</h2>
                <p>{t("communityOverviewDescription")}</p>
              </div>
              <div className="community-overview-count" aria-live="polite">
                <strong>{loading ? "—" : activeItems.length}</strong>
                <span>{loading ? t("loadingReportsShort") : activeItems.length === 1 ? t("activeReport") : t("activeReports")}</span>
              </div>
            </div>
            <div className="community-overview-stats">
              <div><span className="overview-stat-icon lost"><Search size={17} /></span><strong>{loading ? "—" : lostCount}</strong><span>{t("peopleLooking")}</span></div>
              <div><span className="overview-stat-icon found"><Check size={17} /></span><strong>{loading ? "—" : foundCount}</strong><span>{t("foundReportsCount")}</span></div>
              <div><span className="overview-stat-icon safe"><ShieldCheck size={17} /></span><strong>{t("private")}</strong><span>{t("contactProtected")}</span></div>
            </div>
            <div className="community-next-steps">
              <div className="next-step-card next-step-search">
                <span className="next-step-icon"><Search size={18} /></span>
                <span className="eyebrow">{t("startWithBoard")}</span>
                <h3>{t("findOtherSide")}</h3>
                <p>{t("compareBeforeContact")}</p>
                <button type="button" onClick={() => document.getElementById("community-board")?.scrollIntoView({ behavior: "smooth" })}>{t("browseReports")} <ArrowRight size={15} /></button>
              </div>
              <div className="next-step-card next-step-match">
                <span className="next-step-icon"><Sparkles size={18} /></span>
                <span className="eyebrow">{t("howMatchesWork")}</span>
                <h3>{t("leadNotVerdict")}</h3>
                <p>{t("confirmDetailsPrivately")}</p>
                <span className="next-step-footnote"><ShieldCheck size={14} /> {t("contactProtected")}</span>
              </div>
            </div>
            <div className="community-safety-note"><ShieldCheck size={20} /><p><strong>{t("meetSafely")}</strong> {t("safetyCopy")}</p></div>
          </div>
        </section>

        <section className="faq-section" aria-labelledby="faq-title">
          <div className="faq-intro">
            <span className="eyebrow">{t("goodToKnow")}</span>
            <h2 id="faq-title">{t("faqTitle")}</h2>
            <p>{t("faqIntro")}</p>
          </div>
          <div className="faq-list">
            <details><summary>{t("howReportLost")}</summary><p>{t("howReportLostAnswer")}</p></details>
            <details><summary>{t("howMatchesRanked")}</summary><p>{t("howMatchesRankedAnswer")}</p></details>
            <details><summary>{t("canReportFound")}</summary><p>{t("canReportFoundAnswer")}</p></details>
            <details><summary>{t("isMatchProof")}</summary><p>{t("isMatchProofAnswer")}</p></details>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="footer-main">
          <div className="footer-brand-column">
            <a className="brand" href="#discover" aria-label={t("home")}><span className="brand-mark"><MapPin size={20} fill="currentColor" /></span><span className="brand-word">FindIt <span className="brand-ai">AI</span></span></a>
            <p>{t("footerDescription")}</p>
            <span className="footer-status"><span className="live-dot" /> {t("communityPlatform")}</span>
          </div>
          <div className="footer-column"><strong>{t("forIndividuals")}</strong><a href="#community-board">{t("navSearch")}</a><button onClick={() => openReport("lost")}>{t("reportLostItem")}</button><button onClick={() => openReport("found")}>{t("reportFoundItem")}</button><a href="#how-it-works">{t("navHow")}</a></div>
          <div className="footer-column"><strong>{t("forOrganizations")}</strong><a href="#organizations">{t("campusSolutions")}</a><a href="#organizations">{t("eventsVenues")}</a><a href="#organizations">{t("partnerships")}</a></div>
          <div className="footer-column"><strong>FindIt AI</strong><a href="#discover">{t("aboutPlatform")}</a><a href="#faq-title">{t("helpFaqs")}</a><a href="#discover">{t("privacyFirst")}</a></div>
        </div>
        <div className="footer-bottom"><span>© {new Date().getFullYear()} FindIt AI. {t("footerCopyright")}</span><span>{t("footerSlogan")}</span></div>
      </footer>

      {showAuth && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowAuth(false); }}>
          <section className="modal auth-modal" role="dialog" aria-modal="true" aria-labelledby="auth-title">
            <div className="modal-header">
              <div>
  <div className="eyebrow">
    <ShieldCheck size={13} /> {isSupabaseConfigured ? t("secureAccount") : t("localDemoProfile")}
  </div>

  <h2 id="auth-title">
    {authMode === "login"
      ? t("authLoginTitle")
      : isSupabaseConfigured ? t("authRegisterTitle") : t("authDemoTitle")}
  </h2>

  <p>
    {isSupabaseConfigured
      ? t("authCloudDescription")
      : t("authDemoDescription")}
  </p>
</div>
            </div>
            {authError && <div className="alert alert-error" role="alert">{translateMessage(language, authError)}</div>}
            <form className="report-form auth-form" onSubmit={submitAuth}>
              {authMode === "register" && (
  <label className="field-label">{t("chooseCountry")}
    <select value={authCountry} onChange={(event) => setAuthCountry(event.target.value)}>
      {countryOptions.map(([name, flag]) => name !== "All countries" && <option key={name} value={name}>{flag}  {formatCountry(language, name)}</option>)}
    </select>
  </label>
)}
<label className="field-label">
  {t("email")}
  <input
    type="email"
    required
    autoComplete="email"
    value={authEmail}
    onChange={(event) => setAuthEmail(event.target.value)}
    placeholder="name@university.edu"
  />
</label>
              {isSupabaseConfigured ? (
                <label className="field-label">{t("password")}
                  <input
                    type="password"
                    required
                    minLength={8}
                    maxLength={128}
                    autoComplete={authMode === "login" ? "current-password" : "new-password"}
                    value={authPassword}
                    onChange={(event) => setAuthPassword(event.target.value)}
                    placeholder={t("passwordHint")}
                  />
                </label>
              ) : (
                <p className="privacy-note">{t("demoOnly")}</p>
              )}
              <button className="button button-primary submit-button" type="submit" disabled={authBusy}>{authBusy ? t("wait") : authMode === "login" ? t("signIn") : t("createAccount")} <ArrowRight size={17} /></button>
            </form>
            <p className="auth-switch">{authMode === "login" ? t("newToFindIt") : t("alreadyHaveAccount")} <button onClick={() => { setAuthMode(authMode === "login" ? "register" : "login"); setAuthError(""); }}>{authMode === "login" ? t("switchToRegister") : t("signIn")}</button></p>
          </section>
        </div>
      )}

      {showReport && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowReport(false); }}>
          <section className="modal report-modal" role="dialog" aria-modal="true" aria-labelledby="report-title">
            <div className="modal-header">
              <div><div className="eyebrow">{t("reportModalEyebrow")}</div><h2 id="report-title">{t("createReport")}</h2><p>{t("reportPrompt")}</p></div>
              <button className="icon-button" type="button" onClick={() => setShowReport(false)} aria-label={t("closeDialog")}><X size={20} /></button>
            </div>
            <div className="type-switch">
              <button className={reportType === "lost" ? "type-option active-lost" : "type-option"} type="button" onClick={() => setReportType("lost")}><Search size={16} /> {t("lostToggle")}</button>
              <button className={reportType === "found" ? "type-option active-found" : "type-option"} type="button" onClick={() => setReportType("found")}><Check size={16} /> {t("foundToggle")}</button>
            </div>
            <form onSubmit={submitReport} className="report-form">
              {error && <div className="alert alert-error" role="alert">{translateMessage(language, error)}</div>}
              <label className="field-label">{t("itemName")}<input required minLength={2} maxLength={120} value={form.title} onChange={(event) => updateForm("title", event.target.value)} placeholder={t("itemExample")} /><span className="field-hint">{t("titleHint")}</span></label>
              <div className="form-row">
                <label className="field-label">{t("category")}<select value={form.category} onChange={(event) => updateForm("category", event.target.value)}>{["Electronics", "Accessories", "Documents", "Books", "Clothing", "Personal item", "Other"].map((value) => <option key={value} value={value}>{categoryLabel(value, t)}</option>)}</select><ChevronDown className="select-chevron" size={15} /></label>
                <label className="field-label">{t("campus")}<input required minLength={2} maxLength={120} value={form.campus} onChange={(event) => updateForm("campus", event.target.value)} /></label>
              </div>
              <label className="field-label event-date-field">
                <span>{reportType === "lost" ? t("dateLost") : t("dateFound")}</span>
                <input
                  type="date"
                  required
                  max={toLocalDateTimeInput().slice(0, 10)}
                  value={form.occurred_at.slice(0, 10)}
                  onChange={(event) => updateForm("occurred_at", event.target.value ? `${event.target.value}T${form.occurred_at.slice(11, 16) || "12:00"}` : form.occurred_at)}
                  aria-label={reportType === "lost" ? t("dateLost") : t("dateFound")}
                />
              </label>
              <div className="field-label"><span>{t("locationQuestion").replace("{action}", reportType === "lost" ? t("lastSeen") : t("foundAt"))} <span className="required-label">{t("chooseOnMap")}</span></span><GoogleMapPicker country={country} language={language} value={selectedLocation} onChange={setSelectedLocation} /></div>
              <label className="field-label">{t("details")} <span className="optional-label">{t("optional")}</span><textarea maxLength={1000} rows={3} value={form.description} onChange={(event) => updateForm("description", event.target.value)} placeholder={t("detailPlaceholder")} /></label>
              <label className="field-label">{t("photo")} <span className="required-label">{t("required")}</span>
                <span className="upload-box">
                  {previewUrl ? <img src={previewUrl} alt={t("imagePreview")} className="upload-preview" /> : <span className="upload-placeholder"><UploadCloud size={25} /><strong>{t("chooseImage")}</strong><small>{t("imageLimits")}</small></span>}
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
              <p className="privacy-note"><ShieldCheck size={15} /> {isSupabaseConfigured ? t("photoCloud") : t("photoLocal")} {t("photoPrivacy")}</p>
              {!currentUser && <p className="map-status map-error" role="status">{t("signInBeforeReport")}</p>}
              <button className="button button-primary submit-button" type="submit" disabled={submitting}>{submitting ? t("submitting") : t("submitReport")} <ArrowRight size={17} /></button>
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
      <Search size={13} /> {t("matchingType")}
    </div>

    <h2 id="matches-title">{t("possibleMatches")}</h2>

    <p>
      For "{matchesFor.title}" · {matchesFor.item_type} report
    </p>
  </div>

  <button
    className="icon-button"
    onClick={() => setMatchesFor(null)}
    aria-label={t("closeDialog")}
  >
    <X size={20} />
  </button>
</div>

{matches.length === 0 ? (
  <div className="empty-state compact">
    <span className="empty-icon">
      <Search size={24} />
    </span>
    <strong>{t("noStrongMatches")}</strong>
    <p>
      {t("addMoreDetails")}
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
            {match.item_type === "lost" ? t("lostLabel") : t("foundLabel")} · {categoryLabel(match.category, t)}
          </span>

          <small>
            <MapPin size={12} />
            {match.campus} · {match.location}
          </small>

          <small>
            {match.matchReasons.map((reason) => translateMatchReason(language, reason)).join(" · ")}
          </small>
        </div>

        <div className="similarity">
          <strong>{match.matchScore}/100</strong>
          <span>{t("matchPoints")}</span>
          {match.owner_id !== currentUser?.id && <button className="match-link" type="button" onClick={() => openContact(match)}>{t("contactOwner")}</button>}
        </div>
      </div>
    ))}
  </div>
)}

<p className="match-disclaimer">
  <ShieldCheck size={15} />
  {t("matchDisclaimer")}
</p>

          </section>
        </div>
      )}
      {contactItem && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setContactItem(null); }}>
          <section className="modal report-modal" role="dialog" aria-modal="true" aria-labelledby="contact-title">
            <div className="modal-header">
              <div><div className="eyebrow">{t("contactEyebrow")}</div><h2 id="contact-title">{t("contactTitle")}</h2><p>{contactItem.title} · {contactItem.campus}</p></div>
              <button className="icon-button" type="button" onClick={() => setContactItem(null)} aria-label={t("closeDialog")}><X size={20}/></button>
            </div>
            <form className="report-form" onSubmit={sendContactRequest}>
              <label className="field-label">{t("yourMessage")}
                <textarea minLength={10} maxLength={1200} required rows={5} value={contactMessage} onChange={(event) => setContactMessage(event.target.value)} placeholder={t("contactPlaceholder")} />
              </label>
              <p className="privacy-note"><ShieldCheck size={15}/> {t("contactPrivacy")}</p>
              <button className="button button-primary submit-button" type="submit" disabled={contactBusy}>{contactBusy ? t("sending") : t("sendPrivateRequest")} <ArrowRight size={17}/></button>
            </form>
          </section>
        </div>
      )}

      {showInbox && (
        <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setShowInbox(false); }}>
          <section className="modal matches-modal" role="dialog" aria-modal="true" aria-labelledby="inbox-title">
            <div className="modal-header">
              <div><div className="eyebrow">{t("privateMessages")}</div><h2 id="inbox-title">{t("inboxTitle")}</h2><p>{t("inboxDescription")}</p></div>
              <div className="row" style={{ gap: "8px" }}>
                <button className="button button-outline button-small" type="button" onClick={() => {
                  if (backendSession && currentUser) {
                    void listContactRequests(currentUser.id, backendSession.access_token).then(setContactRequests).catch((err) => setError(err instanceof Error ? err.message : "Could not refresh inbox."));
                  }
                }}>{t("refreshInbox")}</button>
                <button className="icon-button" type="button" onClick={() => setShowInbox(false)} aria-label={t("closeDialog")}><X size={20}/></button>
              </div>
            </div>
            {contactRequests.length === 0 ? (
              <div className="empty-state compact"><strong>{t("noContactRequests")}</strong><p>{t("inboxEmptyHint")}</p></div>
            ) : (
              <div className="match-results">
                {contactRequests.map((request) => {
                  const received = request.owner_id === currentUser?.id;
                  const relatedItem = items.find((item) => item.id === request.item_id);
                  const statusLabel = request.status === "pending" ? t("pending") : request.status === "accepted" ? t("accepted") : t("declined");
                  return (
                    <article className="match-result" key={request.id}>
                      <div className="match-result-info">
                        <strong>{received ? t("incomingRequest") : t("sentRequest")}{relatedItem ? `: ${relatedItem.title}` : ""}</strong>
                        <span>{statusLabel} · {new Date(request.created_at).toLocaleString(locale)}</span>
                        <p>{request.message}</p>
                        {request.owner_reply && <small>{t("ownerReply")}: {request.owner_reply}</small>}
                        {received && request.status === "pending" && (
                          <div className="form-row">
                            <button className="button button-primary button-small" type="button" disabled={contactBusy} onClick={() => void updateContactRequest(request, "accepted")}>{t("accept")}</button>
                            <button className="button button-outline button-small" type="button" disabled={contactBusy} onClick={() => void updateContactRequest(request, "declined")}>{t("decline")}</button>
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
