import { SubtitleBlock } from "./srtUtils";
import { EntityItem } from "./App";

export interface StoryProfile {
  id: string;
  name: string;
  description?: string;
  genre?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SavedProjectState {
  fileName: string;
  srtContent: string;
  blocks: SubtitleBlock[];
  currentChunkIndex: number;
  entitiesList: EntityItem[];
  selectedStoryId?: string;
  storySummary: string | null;
  summaryLengthLimit?: number;
  sourceLang: string;
  targetLang: string;
  style: string;
  recapSubOption: "concise" | "full" | "comedy";
  audioTimingSync: boolean;
  nonSpeechSounds?: "include" | "filter";
  noIndependentVowels?: boolean;
  engine: string;
  tone: string;
  context: string;
  customGlossary: string;
  batchSize: number;
  updatedAt: number;
}

const DB_NAME = "KhmerSubtitleAITranslatorDB";
const STORE_NAME = "project_state";
const KEY_NAME = "current_active_project";
const LOCAL_STORAGE_KEY = "khmer_sub_active_project_backup";
export const STORIES_STORAGE_KEY = "khmer_sub_story_profiles_v1";
export const ENTITIES_STORAGE_KEY = "khmer_sub_persistent_entities_v1";
export const ACTIVE_STORY_KEY = "khmer_sub_active_story_id_v1";

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      return reject(new Error("IndexedDB not available"));
    }
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveProjectData(data: SavedProjectState): Promise<void> {
  try {
    // 1. Save to IndexedDB (asynchronous, non-blocking, handles 100,000+ items with ease)
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.put(data, KEY_NAME);
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });

    // 2. Only save to localStorage for small files (< 1,500 blocks).
    // Synchronous JSON.stringify on 100,000 blocks would freeze the browser UI thread!
    if (data.blocks && data.blocks.length < 1500) {
      try {
        const jsonStr = JSON.stringify(data);
        if (jsonStr.length < 2 * 1024 * 1024) {
          localStorage.setItem(LOCAL_STORAGE_KEY, jsonStr);
        }
      } catch {
        // Ignore localStorage quota errors
      }
    }
  } catch (err) {
    console.warn("Failed to save to IndexedDB:", err);
    if (data.blocks && data.blocks.length < 1500) {
      try {
        localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(data));
      } catch (e) {
        console.error("Storage error:", e);
      }
    }
  }
}

export async function loadProjectData(): Promise<SavedProjectState | null> {
  try {
    const db = await openDB();
    const result = await new Promise<SavedProjectState | null>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(KEY_NAME);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });

    if (result && (result.blocks?.length > 0 || result.fileName)) {
      return result;
    }
  } catch (err) {
    console.warn("Could not read from IndexedDB, trying localStorage fallback:", err);
  }

  // Fallback to localStorage
  try {
    const saved = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      return parsed;
    }
  } catch (e) {
    console.error("Failed to parse saved project from localStorage:", e);
  }

  return null;
}

export async function clearProjectData(): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, "readwrite");
      const store = tx.objectStore(STORE_NAME);
      const req = store.clear();
      req.onsuccess = () => resolve();
      req.onerror = () => reject(req.error);
    });
  } catch (err) {
    console.warn("Error clearing IndexedDB store:", err);
  }

  try {
    localStorage.removeItem(LOCAL_STORAGE_KEY);
    // Clear legacy project keys and persistent entities, preserving only user's library of story profiles
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const key = localStorage.key(i);
      if (key && (key.startsWith("khmer_sub_") || key.startsWith("KhmerSubtitle"))) {
        if (key !== STORIES_STORAGE_KEY && key !== ACTIVE_STORY_KEY) {
          localStorage.removeItem(key);
        }
      }
    }
  } catch (e) {
    console.warn("Error clearing localStorage:", e);
  }
}

// ==================== STORY PROFILES & PERSISTENT GLOSSARY ====================

export function loadStoryProfiles(): StoryProfile[] {
  try {
    const raw = localStorage.getItem(STORIES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch (e) {
    console.error("Failed to load story profiles:", e);
  }
  return [];
}

export function saveStoryProfiles(profiles: StoryProfile[]): void {
  try {
    localStorage.setItem(STORIES_STORAGE_KEY, JSON.stringify(profiles));
  } catch (e) {
    console.error("Failed to save story profiles:", e);
  }
}

export const STOPWORDS = new Set([
  "a", "about", "above", "after", "again", "against", "all", "am", "an", "and",
  "any", "are", "aren't", "as", "at", "be", "because", "been", "before", "being",
  "below", "between", "both", "but", "by", "can't", "cannot", "could", "couldn't",
  "did", "didn't", "do", "does", "doesn't", "doing", "don't", "down", "during",
  "each", "end", "ended", "ending", "even", "few", "fight", "for", "from", "front",
  "further", "had", "hadn't", "has", "hasn't", "have", "haven't", "having", "he",
  "he'd", "he'll", "he's", "her", "here", "here's", "hers", "herself", "him",
  "himself", "his", "how", "how's", "i", "i'd", "i'll", "i'm", "i've", "if", "in",
  "into", "is", "isn't", "it", "it's", "its", "itself", "know", "knows", "knew",
  "let's", "look", "looks", "looking", "me", "more", "most", "mustn't", "my",
  "myself", "named", "name", "no", "nor", "not", "of", "off", "on", "once", "only",
  "or", "other", "ought", "our", "ours", "ourselves", "out", "over", "own", "same",
  "shan't", "she", "she'd", "she'll", "she's", "should", "shouldn't", "so", "some",
  "still", "story", "stories", "start", "starts", "started", "such", "than", "that",
  "that's", "the", "their", "theirs", "them", "themselves", "then", "there",
  "there's", "these", "they", "they'd", "they'll", "they're", "they've", "this",
  "those", "through", "to", "too", "under", "until", "up", "very", "was", "wasn't",
  "we", "we'd", "we'll", "we're", "we've", "were", "weren't", "what", "what's",
  "when", "when's", "where", "where's", "which", "while", "who", "who's", "whom",
  "why", "why's", "will", "with", "won't", "work", "works", "working", "would",
  "wouldn't", "you", "you'd", "you'll", "you're", "you've", "your", "yours",
  "yourself", "yourselves", "beast", "terrifying"
]);

export function isCorruptOrStopwordEntity(original: string, translated?: string): boolean {
  if (!original) return true;
  const lower = original.trim().toLowerCase();
  if (lower.length <= 1) return true;
  if (STOPWORDS.has(lower)) return true;
  if (lower.length <= 2 && !/^[A-Z]{2}$/.test(original.trim())) return true;
  if (translated) {
    if (/សតអរយ|បអុីសត|បេហ្គីនស|តអឺរីហ្វយអុីង|លអ៊ូកស|ហ្វរោនត|អោហ្វ|នាមេដ|អេវេន/.test(translated)) {
      return true;
    }
  }
  return false;
}

export function loadPersistentEntities(): EntityItem[] {
  try {
    const raw = localStorage.getItem(ENTITIES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const cleaned = parsed.filter(item => item && item.original && !isCorruptOrStopwordEntity(item.original, item.translated));
        if (cleaned.length !== parsed.length) {
          localStorage.setItem(ENTITIES_STORAGE_KEY, JSON.stringify(cleaned));
        }
        return cleaned;
      }
    }
  } catch (e) {
    console.error("Failed to load persistent entities:", e);
  }
  return [];
}

export function savePersistentEntities(entities: EntityItem[]): void {
  try {
    const cleaned = (entities || []).filter(item => item && item.original && !isCorruptOrStopwordEntity(item.original, item.translated));
    localStorage.setItem(ENTITIES_STORAGE_KEY, JSON.stringify(cleaned));
  } catch (e) {
    console.error("Failed to save persistent entities:", e);
  }
}

export function loadActiveStoryId(): string {
  try {
    return localStorage.getItem(ACTIVE_STORY_KEY) || "";
  } catch {
    return "";
  }
}

export function saveActiveStoryId(storyId: string): void {
  try {
    if (!storyId) {
      localStorage.removeItem(ACTIVE_STORY_KEY);
    } else {
      localStorage.setItem(ACTIVE_STORY_KEY, storyId);
    }
  } catch (e) {
    console.error("Failed to save active story id:", e);
  }
}

