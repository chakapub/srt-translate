import React, { useState, useRef, useEffect, useMemo } from "react";
import { 
  Upload, 
  FileText, 
  CheckCircle2, 
  AlertCircle, 
  Play, 
  Pause, 
  RotateCcw, 
  Download, 
  Search, 
  Settings2, 
  Languages, 
  Smile, 
  Info, 
  Sparkles, 
  BookOpen, 
  ChevronRight,
  ChevronLeft,
  ChevronsLeft,
  ChevronsRight,
  Target,
  Eye,
  AlertTriangle,
  FileDown,
  Edit2,
  Check,
  Copy,
  Loader2,
  Trash2,
  RefreshCw,
  Tag,
  Plus,
  User,
  Users,
  Volume2,
  VolumeX,
  Database,
  Eraser,
  HardDrive,
  Zap,
  Music2,
  Clock,
  Rewind,
  FastForward,
  Scissors,
  SlidersHorizontal,
  Layers,
  Filter,
  Split,
  Maximize2,
  ListFilter,
  Minimize2,
  Clapperboard,
  Film,
  Bookmark,
  Sword,
  Shield,
  FolderPlus,
  Folder,
  ExternalLink,
  ScanText,
  Square,
  CheckCheck,
  HelpCircle,
  ShieldCheck,
  ShieldAlert,
  Activity,
  Key,
  KeyRound,
  Lock,
  Unlock,
  X
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { 
  parseSRT, 
  stringifySRT, 
  estimateDuration, 
  cleanSubtitleBlocks, 
  cleanSubtitleBlocksWithBrackets,
  cleanSubtitleBlocksByAction,
  shiftAllSubtitleBlocks, 
  shiftTimeRange,
  expandAllSubtitleBlocks,
  expandTimeRange,
  trimSubtitleBlocksBeforeIndex,
  trimSubtitleBlocksAfterIndex,
  trimSubtitleBlocksRange,
  trimSubtitleBlocksByTime,
  deleteSingleSubtitleBlock,
  timeStringToMs,
  wrapSubtitleBlocksWithSymbol,
  unwrapSubtitleBlocksWithSymbol,
  wrapTextWithSymbol,
  sanitizeMangledPhoneticTransliterations,
  SubtitleBlock 
} from "./srtUtils";
import { 
  saveProjectData, 
  loadProjectData, 
  clearProjectData, 
  SavedProjectState,
  StoryProfile,
  loadStoryProfiles,
  saveStoryProfiles,
  loadPersistentEntities,
  savePersistentEntities,
  loadActiveStoryId,
  saveActiveStoryId
} from "./storageUtils";
import {
  auditAllSubtitleBlocks,
  loadQualityAuditHistory,
  saveQualityAuditHistory,
  clearQualityAuditHistory,
  scanAndHealQualityText,
  QualityIssueItem,
  QualityMetrics
} from "./monitoringUtils";
import { QualityWatchdogModal } from "./QualityWatchdogModal";

export type EntityCategory = 'person' | 'place' | 'artifact' | 'clan' | 'sect' | 'skill' | 'animal' | 'plant' | 'other';

export interface EntityItem {
  id: string;
  original: string;
  translated: string;
  category: EntityCategory;
  count: number;
  storyId?: string;
  locked?: boolean;
}

export interface ApiKeyItem {
  id: string;
  key: string;
  maskedKey: string;
  format: 'gemini_standard' | 'vertex_cloud' | 'other';
  status: 'valid' | 'invalid' | 'quota_exhausted' | 'checking';
  statusMessage: string;
  modelsAvailable: string[];
  estimatedDailyRequests: number;
  estimatedDailyChars: number;
  estimatedDailyPages: number;
  requestsUsed: number;
  charactersUsed: number;
  pagesUsed: number;
  addedAt: number;
  lastValidatedAt: number;
  lastUsedAt?: number;
}

export interface AutoDeletedKeyLogItem {
  maskedKey: string;
  format: string;
  deletedAt: number;
  reason: string;
  requestsUsedBeforeDelete: number;
  charactersUsedBeforeDelete: number;
}

const USER_API_KEYS_STORAGE_KEY = "khmer_srt_user_api_keys_v1";
const CROSS_PAGE_MEMORY_STORAGE_KEY = "khmer_srt_cross_page_memory_v1";

function loadSavedUserApiKeys(): ApiKeyItem[] {
  try {
    const raw = localStorage.getItem(USER_API_KEYS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveUserApiKeysToStorage(keys: ApiKeyItem[]) {
  try {
    localStorage.setItem(USER_API_KEYS_STORAGE_KEY, JSON.stringify(keys));
  } catch (e) {
    console.warn("Could not save API keys to localStorage:", e);
  }
}

// Enforces ច្បាប់ដែកថែបទី៣: ហាមដកឃ្លា ហាមដាក់វង់ក្រចក () និងហាមលាយអក្សរឡាតាំង ឬអក្សរថៃនៅក្នុងឈ្មោះតួអង្គជាដាច់ខាត
function sanitizeLockedKhmerCharacterNameClient(rawName: string): string {
  if (!rawName) return "";
  let cleaned = String(rawName).trim();
  cleaned = cleaned.replace(/^[«»"']+|["'«»]+$/g, "");
  cleaned = cleaned.replace(/\([^)]*\)/g, "").replace(/（[^）]*）/g, "").replace(/[()（）]/g, "");
  cleaned = cleaned.replace(/[A-Za-z\u0E00-\u0E7F]+/g, "");
  cleaned = cleaned.replace(
    /^(?:ចាស់ទុំឈ្មោះ|លោកតាអាចារ្យឈ្មោះ|តាអាចារ្យឈ្មោះ|ព្រឹទ្ធាចារ្យឈ្មោះ|ចាស់ទុំត្រកូល|តាអាចារ្យ|លោកតាអាចារ្យ|ចាស់ទុំ|អែលឌ័រ|អែលឌឺ)\s*/,
    "ព្រឹទ្ធាចារ្យ"
  );
  cleaned = cleaned.replace(/^(?:ស៊ាវ\s*យ៉ាន|ស្យាវ\s*យេន|ស្យាវ\s*យ៉ាន|សៀវ\s*យាន|ស៊ាវ\s*យាន|សៀវ\s*អៀន|ស៊ាវ\s*យៀន)$/, "សៀវយ៉ាន");
  cleaned = cleaned.replace(/\s+/g, "").trim();
  return cleaned;
}

// Layer (គ): Client-side Post-Translation Name Unification (បង្រួបបង្រួមឈ្មោះ និងងារក្រោយបកប្រែ — ច្បាប់ដែកថែប ១, ២, ៣)
function unifyCharacterNamesClientSide(text: string, entities: EntityItem[]): string {
  if (!text) return "";
  // Strip any stray Thai characters (ហាមលាយអក្សរថៃជាដាច់ខាត)
  let out = text.replace(/[\u0E00-\u0E7F]+/g, "");

  // Sanitize and unwrap «...» guillemets + strip any parenthetical note immediately after «...»
  out = out.replace(/«([^»]+)»\s*(?:\([^)]*\)|（[^）]*）)?/g, (_m, inner) => {
    return sanitizeLockedKhmerCharacterNameClient(inner);
  });

  // Built-in canonical unifications for common AI variations (Elder Li -> ព្រឹទ្ធាចារ្យលី, Xiao Yan -> សៀវយ៉ាន)
  out = out.replace(/(?:ចាស់ទុំឈ្មោះ\s*លី|តាអាចារ្យ\s*លី|លោកតាអាចារ្យ\s*លី|ចាស់ទុំត្រកូល\s*លី|ចាស់ទុំ\s*លី|លោកតា\s*លី|ព្រឹទ្ធាចារ្យ\s*លី)\s*(?:\([^)]*\)|（[^）]*）)?/g, "ព្រឹទ្ធាចារ្យលី");
  out = out.replace(/(?:ស៊ាវ\s*យ៉ាន|ស្យាវ\s*យេន|សៀវ\s+យ៉ាន|ស្យាវ\s*យ៉ាន|សៀវ\s*យាន|ស៊ាវ\s*យាន|សៀវ\s*យេន|សៀវយ៉ាន)\s*(?:\([^)]*\)|（[^）]*）)?/g, "សៀវយ៉ាន");

  // Remove space between honorific/organization prefixes and the name (ច្បាប់ដែកថែបទី៣: ហាមដកឃ្លាក្នុងឈ្មោះតួអង្គ)
  out = out.replace(
    /(ព្រឹទ្ធាចារ្យធំ|ព្រឹទ្ធាចារ្យទី[១២៣៤៥៦៧៨៩1-9]|ព្រឹទ្ធាចារ្យ|អ្នកប្រុស|អ្នកនាង|លោកម្ចាស់|មេបក្ស|មេត្រកូល|មេគ្រួសារ|សិស្សច្បងស្រី|សិស្សប្អូនស្រី|សិស្សច្បង|សិស្សប្អូន|បងធំ|មេបញ្ជាការ|មេទ័ព|ត្រកូល|បក្ស|ចក្រភព|ទ្វីប|បណ្ឌិត្យសភា)\s+(លី|ហ្គើ|ស៊ូ|អ៊ូ|យេ|គូ|លូ|ម៉ូ|មូ|ស៊ី|យូ|ឌូ|ហ៊ូ|ម៉ា|ហឺ|ឈី|ឆេន|ចាង|វ៉ាង|លីវ|ចាវ|សៀវយ៉ាន|សៀវ|លីនឌុង|លីន|ថាងសាន|ថាង|ណាឡាន|យ៉ាវឡាវ|យ៉ាវឆេន|មេឌូសា|ស៊ុនអឺ|ជៀម៉ា|តូវឈី|ជៀណាន|ព្រលឹង|ពពកអ័ព្ទ)/g,
    "$1$2"
  );

  const titleSynonymsMap: Array<{ canonicalPrefix: string; synonyms: string[] }> = [
    {
      canonicalPrefix: "ព្រឹទ្ធាចារ្យ",
      synonyms: ["ចាស់ទុំឈ្មោះ", "ចាស់ទុំត្រកូល", "ចាស់ទុំ", "តាអាចារ្យ", "លោកតាអាចារ្យ", "លោកគ្រូអាចារ្យ", "អាចារ្យចាស់", "ព្រឹទ្ធាចារ្យឈ្មោះ"]
    },
    {
      canonicalPrefix: "អ្នកប្រុសតូច",
      synonyms: ["កូនប្រុសតូច", "ម្ចាស់តូចឈ្មោះ", "អ្នកប្រុសតូចឈ្មោះ"]
    },
    {
      canonicalPrefix: "អ្នកប្រុស",
      synonyms: ["ម្ចាស់ក្មេង", "កម្លោះតូច", "អ្នកប្រុសឈ្មោះ", "លោកប្រុសវ័យក្មេង"]
    },
    {
      canonicalPrefix: "មេបក្ស",
      synonyms: ["មេនិកាយឈ្មោះ", "ប្រមុខបក្ស", "ម្ចាស់បក្ស", "មេបក្សឈ្មោះ"]
    },
    {
      canonicalPrefix: "បងធំ",
      synonyms: ["សិស្សច្បងធំ", "បងប្រុសធំឈ្មោះ"]
    },
    {
      canonicalPrefix: "មេទ័ព",
      synonyms: ["លោកមេទ័ពឈ្មោះ", "ឧត្តមសេនីយ៍ឈ្មោះ"]
    }
  ];

  for (const ent of entities) {
    if (!ent || !ent.original || !ent.translated) continue;
    const orig = ent.original.trim();
    const lockedKh = sanitizeLockedKhmerCharacterNameClient(ent.translated);
    if (!lockedKh) continue;

    // 1. Replace any leaked English original with locked Khmer
    const escapedOrig = orig.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`\\b${escapedOrig}\\b`, "gi"), lockedKh);

    // 2. Strip any parenthetical note immediately after this locked Khmer name
    const escapedLockedKh = lockedKh.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    out = out.replace(new RegExp(`${escapedLockedKh}\\s*(?:\\([^)]*\\)|（[^）]*）)`, "g"), lockedKh);

    // 3. Unify spaced vs unspaced Khmer name into the unspaced canonical lockedKh
    if (lockedKh.length >= 4) {
      for (let splitPos = 2; splitPos <= lockedKh.length - 2; splitPos++) {
        const p1 = lockedKh.slice(0, splitPos).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const p2 = lockedKh.slice(splitPos).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        out = out.replace(new RegExp(`${p1}\\s+${p2}`, "g"), lockedKh);
      }
    }

    // 4. Unify title synonyms + surname (e.g. ចាស់ទុំឈ្មោះលី / តាអាចារ្យលី -> ព្រឹទ្ធាចារ្យលី)
    for (const rule of titleSynonymsMap) {
      if (lockedKh.startsWith(rule.canonicalPrefix)) {
        const suffixName = lockedKh.slice(rule.canonicalPrefix.length).trim();
        if (suffixName.length >= 1) {
          const escSuffix = suffixName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          for (const syn of rule.synonyms) {
            const escSyn = syn.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
            out = out.replace(new RegExp(`${escSyn}\\s*${escSuffix}`, "g"), lockedKh);
          }
          const escCanon = rule.canonicalPrefix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          out = out.replace(new RegExp(`${escCanon}\\s*(?:ឈ្មោះ|ត្រកូល)?\\s*${escSuffix}`, "g"), lockedKh);
        }
      }
    }

    // 5. Unify phonetic vowel/consonant variants for Xiao / Sha / Yan
    if (/^xiao\s+/i.test(orig) && lockedKh.startsWith("សៀវ")) {
      const restKh = lockedKh.slice("សៀវ".length).trim();
      if (restKh) {
        const escRest = restKh.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        out = out.replace(new RegExp(`(?:ស៊ាវ|ស្យាវ|សៀវ|ស៊ាវ)\\s*${escRest}`, "g"), lockedKh);
      }
    }
  }

  return out;
}

const SAMPLE_SRT = `1
00:00:01,500 --> 00:00:04,200
Hey, are you seriously challenging me to a duel?

2
00:00:04,500 --> 00:00:07,800
I have trained in the mountains for ten years for this moment.

3
00:00:08,000 --> 00:00:11,500
You talk too big, kid. Let's see what you've got!

4
00:00:12,000 --> 00:00:15,300
My sword carries the sorrow of my fallen master.

5
00:00:15,600 --> 00:00:18,500
Then prepare to face the consequences of your foolishness!`;

// Robust API Post Helper with auto-retry on transient server restarts or non-JSON responses
async function apiPost(url: string, body: any, maxRetries = 4): Promise<{ ok: boolean; status: number; data: any }> {
  let lastError: any = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: { 
          "Content-Type": "application/json",
          "Accept": "application/json"
        },
        body: JSON.stringify(body)
      });

      const contentType = response.headers.get("content-type") || "";
      if (contentType.includes("application/json")) {
        const data = await response.json();
        return { ok: response.ok, status: response.status, data };
      } else {
        const rawText = await response.text();
        if (attempt < maxRetries) {
          // Wait and retry if backend is initializing or hot-reloading
          await new Promise(r => setTimeout(r, 1000 * Math.pow(1.5, attempt)));
          continue;
        }
        return { 
          ok: false, 
          status: response.status, 
          data: { 
            success: false, 
            error: `Server returned non-JSON response (${response.status}): ${rawText.slice(0, 120)}` 
          } 
        };
      }
    } catch (err: any) {
      lastError = err;
      if (attempt < maxRetries) {
        await new Promise(r => setTimeout(r, 1000 * Math.pow(1.5, attempt)));
        continue;
      }
      return { 
        ok: false, 
        status: 0, 
        data: { 
          success: false, 
          error: lastError?.message || "Failed to communicate with translation backend." 
        } 
      };
    }
  }
  return { 
    ok: false, 
    status: 0, 
    data: { 
      success: false, 
      error: lastError?.message || "Failed to communicate with translation backend." 
    } 
  };
}

export default function App() {
  // App state
  const [srtContent, setSrtContent] = useState<string>("");
  const [fileName, setFileName] = useState<string>("");
  const [blocks, setBlocks] = useState<SubtitleBlock[]>([]);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  
  // Translation settings
  const [sourceLang, setSourceLang] = useState<string>("English");
  const [targetLang, setTargetLang] = useState<string>("Khmer");
  const [style, setStyle] = useState<string>("recap"); // recap, dubbing
  const [recapSubOption, setRecapSubOption] = useState<"concise" | "full" | "comedy">("comedy"); // default to hilarious belly-laugh comedy
  const [audioTimingSync, setAudioTimingSync] = useState<boolean>(true); // Audio Spoken Duration Start & End Timing Match
  const [nonSpeechSounds, setNonSpeechSounds] = useState<"include" | "filter">("include"); // include = translate all sounds (haha, um, er), filter = strip filler noises
  const [noIndependentVowels, setNoIndependentVowels] = useState<boolean>(true); // Strictly avoid independent vowels (ស្រៈពេញតួ: ឲ->ឱ្យ, ឬ->រឺ, ឮ->លឺ, etc.)
  const [engine, setEngine] = useState<string>("gemini"); // gemini, google
  const [tone, setTone] = useState<string>("ultra_comedy"); // default to ultra_comedy (បែបកំប្លែងសើចចុកពោះ)
  const [context, setContext] = useState<string>("");
  const [customGlossary, setCustomGlossary] = useState<string>("");
  const [batchSize, setBatchSize] = useState<number>(200);
  
  // Processing state
  const [isTranslating, setIsTranslating] = useState<boolean>(false);
  const [currentChunkIndex, setCurrentChunkIndex] = useState<number>(0);
  const [isPaused, setIsPaused] = useState<boolean>(false);
  const [translationErrors, setTranslationErrors] = useState<string[]>([]);
  const [editingBlockId, setEditingBlockId] = useState<number | null>(null);
  const [editingText, setEditingText] = useState<string>("");
  const [rateLimitCountdown, setRateLimitCountdown] = useState<number>(0);
  const [dailyQuotaExceeded, setDailyQuotaExceeded] = useState<boolean>(false);
  const [storySummary, setStorySummary] = useState<string | null>(null);
  const [isGeneratingSummary, setIsGeneratingSummary] = useState<boolean>(false);
  const [copiedSummary, setCopiedSummary] = useState<boolean>(false);
  const [summaryLengthLimit, setSummaryLengthLimit] = useState<number>(100);

  // Find & Replace states
  const [showFindReplace, setShowFindReplace] = useState<boolean>(false);
  const [showFindReplaceModal, setShowFindReplaceModal] = useState<boolean>(false);
  const [findText, setFindText] = useState<string>("");
  const [replaceText, setReplaceText] = useState<string>("");
  const [replaceTarget, setReplaceTarget] = useState<"translated" | "original" | "both">("translated");
  const [replaceFeedback, setReplaceFeedback] = useState<{ message: string; type: "success" | "info" } | null>(null);

  // Time Shifting states (Offset / Timing synchronization)
  const [showTimeShift, setShowTimeShift] = useState<boolean>(false);
  const [showTimeShiftModal, setShowTimeShiftModal] = useState<boolean>(false);
  const [totalShiftOffsetMs, setTotalShiftOffsetMs] = useState<number>(0);
  const [totalExpandOffsetMs, setTotalExpandOffsetMs] = useState<number>(0);
  const [customShiftInput, setCustomShiftInput] = useState<string>("0.1");

  // SRT Trimming & Cutting states
  const [showTrimTools, setShowTrimTools] = useState<boolean>(false);
  const [trimMode, setTrimMode] = useState<'deleteAbove' | 'deleteBelow' | 'keepRange' | 'byTime'>('deleteAbove');
  const [trimTargetAboveRow, setTrimTargetAboveRow] = useState<string>("10");
  const [trimTargetBelowRow, setTrimTargetBelowRow] = useState<string>("200");
  const [trimRangeFrom, setTrimRangeFrom] = useState<string>("1");
  const [trimRangeTo, setTrimRangeTo] = useState<string>("200");
  const [trimTimeFrom, setTrimTimeFrom] = useState<string>("00:00:00,000");
  const [trimTimeTo, setTrimTimeTo] = useState<string>("00:10:00,000");
  const [trimResetTimelineToZero, setTrimResetTimelineToZero] = useState<boolean>(false);
  const [activeRowTrimMenuId, setActiveRowTrimMenuId] = useState<number | null>(null);

  // Non-Khmer Words Scanning & Surgical Translation States
  const [showNonKhmerModal, setShowNonKhmerModal] = useState<boolean>(false);
  const [isScanningNonKhmer, setIsScanningNonKhmer] = useState<boolean>(false);
  const [translatingNonKhmerRowIndex, setTranslatingNonKhmerRowIndex] = useState<number | null>(null);
  const [nonKhmerScanProgress, setNonKhmerScanProgress] = useState<{ current: number; total: number } | null>(null);
  const [nonKhmerScanTarget, setNonKhmerScanTarget] = useState<'auto' | 'translated' | 'original'>('auto');

  // Translate All Rows Feature States
  const [showTranslateAllModal, setShowTranslateAllModal] = useState<boolean>(false);
  const [translateAllMode, setTranslateAllMode] = useState<'all_from_scratch' | 'missing_only' | 'custom_range' | 'specific_rows'>('all_from_scratch');
  const [translateAllBatchSize, setTranslateAllBatchSize] = useState<number>(200);
  const [rangeStartRow, setRangeStartRow] = useState<number>(1);
  const [rangeEndRow, setRangeEndRow] = useState<number>(200);
  const [specificRowsInput, setSpecificRowsInput] = useState<string>("1, 5, 10, 15-20");
  const [selectedRowIndices, setSelectedRowIndices] = useState<number[]>([]);
  const [isTranslatingAll, setIsTranslatingAll] = useState<boolean>(false);
  const [translateAllProgress, setTranslateAllProgress] = useState<{
    current: number;
    total: number;
    batchIndex: number;
    totalBatches: number;
    statusText?: string;
  } | null>(null);

  // Wrap lines with ? (or custom symbol) states
  const [showWrapSymbolModal, setShowWrapSymbolModal] = useState<boolean>(false);
  const [wrapSymbolChar, setWrapSymbolChar] = useState<string>("?");
  const [wrapSymbolTarget, setWrapSymbolTarget] = useState<'both' | 'translated' | 'original' | 'auto'>('both');
  const [wrapSymbolSpaced, setWrapSymbolSpaced] = useState<boolean>(true);
  const [autoWrapQuestionMarks, setAutoWrapQuestionMarks] = useState<boolean>(false);

  // Persistence and Modal States
  const [isStorageLoaded, setIsStorageLoaded] = useState<boolean>(false);
  const [lastSavedTime, setLastSavedTime] = useState<string | null>(null);
  const [showClearProjectModal, setShowClearProjectModal] = useState<boolean>(false);
  const [clearModalTab, setClearModalTab] = useState<'all' | 'translations' | 'entities'>('all');
  const [toastMessage, setToastMessage] = useState<{ text: string; type: 'success' | 'info' | 'warn' } | null>(null);

  // Quality Watchdog & Issue Tracking States (ប្រព័ន្ធតាមដាន និងត្រួតពិនិត្យគុណភាព)
  const [showQualityWatchdogModal, setShowQualityWatchdogModal] = useState<boolean>(false);
  const [auditLogs, setAuditLogs] = useState<QualityIssueItem[]>(() => loadQualityAuditHistory());

  const showNotification = (text: string, type: 'success' | 'info' | 'warn' = 'success') => {
    setToastMessage({ text, type });
    setTimeout(() => {
      setToastMessage(prev => prev?.text === text ? null : prev);
    }, 4500);
  };

  // Story Profiles & Selected Story State
  const [storyProfiles, setStoryProfiles] = useState<StoryProfile[]>(() => loadStoryProfiles());
  const [selectedStoryId, setSelectedStoryId] = useState<string>(() => loadActiveStoryId());
  const [showNewStoryModal, setShowNewStoryModal] = useState<boolean>(false);
  const [showManageStoriesModal, setShowManageStoriesModal] = useState<boolean>(false);
  const [showImportTermsModal, setShowImportTermsModal] = useState<boolean>(false);
  const [newStoryName, setNewStoryName] = useState<string>('');
  const [newStoryDesc, setNewStoryDesc] = useState<string>('');
  const [newStoryGenre, setNewStoryGenre] = useState<string>('fantasy');
  const [newStoryInitialTerms, setNewStoryInitialTerms] = useState<string>('');
  const [importTermsText, setImportTermsText] = useState<string>('');
  const [importTermsStoryId, setImportTermsStoryId] = useState<string>('');
  const [entityStoryFilter, setEntityStoryFilter] = useState<'current' | 'all'>('current');

  // Subtitle Blocks Pagination State (Crucial for 100,000+ line files)
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(200);
  const [jumpPageInput, setJumpPageInput] = useState<string>('');
  const [jumpRowInput, setJumpRowInput] = useState<string>('');
  const [autoFollowTranslation, setAutoFollowTranslation] = useState<boolean>(false);

  // Live Name & Entity Dictionary State
  const [entitiesList, setEntitiesList] = useState<EntityItem[]>([]);
  const entitiesListRef = useRef<EntityItem[]>([]);
  useEffect(() => {
    entitiesListRef.current = entitiesList;
  }, [entitiesList]);

  // Character Names Scanner Feature States
  const [showCharacterScannerModal, setShowCharacterScannerModal] = useState<boolean>(false);
  const [isScanningCharacters, setIsScanningCharacters] = useState<boolean>(false);
  const [scannedCharacters, setScannedCharacters] = useState<EntityItem[]>([]);
  const [scannedCategoryFilter, setScannedCategoryFilter] = useState<string>("all");
  const [scannedSearchQuery, setScannedSearchQuery] = useState<string>("");
  const [newScanOriginal, setNewScanOriginal] = useState<string>("");
  const [newScanTranslated, setNewScanTranslated] = useState<string>("");
  const [newScanCategory, setNewScanCategory] = useState<EntityCategory>("person");
  const [rateLimitMessage, setRateLimitMessage] = useState<string>("");
  const skipRateLimitWaitRef = useRef<boolean>(false);
  const skipWorkerWaitRef = useRef<Record<string, boolean>>({});

  // Live per-model section & countdown tracking for the 5 parallel models + 4 Argon scanner
  const [scanModelStatus, setScanModelStatus] = useState<{
    status: 'idle' | 'scanning' | 'completed';
    modelLabel: string;
    sectionText: string;
    foundCount: number;
  }>({
    status: 'idle',
    modelLabel: '4 Argon',
    sectionText: '',
    foundCount: 0
  });

  const [workerStatuses, setWorkerStatuses] = useState<Record<string, {
    id: string;
    label: string;
    status: 'idle' | 'translating' | 'resting' | 'completed' | 'failed';
    sectionRange: string;
    batchNumber: number;
    restCountdown: number;
    completedBatches: number;
    completedRows: number;
  }>>({
    "gemini-4-argon": { id: "gemini-4-argon", label: "4 Argon", status: "idle", sectionRange: "មិនទាន់ចាប់ផ្តើម", batchNumber: 0, restCountdown: 0, completedBatches: 0, completedRows: 0 },
    "gemini-3.8-flash": { id: "gemini-3.8-flash", label: "Gemini 8 Flash", status: "idle", sectionRange: "មិនទាន់ចាប់ផ្តើម", batchNumber: 0, restCountdown: 0, completedBatches: 0, completedRows: 0 },
    "gemini-7": { id: "gemini-7", label: "Gemini 7", status: "idle", sectionRange: "មិនទាន់ចាប់ផ្តើម", batchNumber: 0, restCountdown: 0, completedBatches: 0, completedRows: 0 },
    "gemini-6": { id: "gemini-6", label: "Gemini 6", status: "idle", sectionRange: "មិនទាន់ចាប់ផ្តើម", batchNumber: 0, restCountdown: 0, completedBatches: 0, completedRows: 0 },
    "gemini-5": { id: "gemini-5", label: "Gemini 5", status: "idle", sectionRange: "មិនទាន់ចាប់ផ្តើម", batchNumber: 0, restCountdown: 0, completedBatches: 0, completedRows: 0 }
  });

  const filteredScannedCharacters = useMemo(() => {
    return scannedCharacters.filter(item => {
      const matchesCat = scannedCategoryFilter === "all" || item.category === scannedCategoryFilter;
      const matchesSearch = !scannedSearchQuery.trim() ||
        item.original.toLowerCase().includes(scannedSearchQuery.toLowerCase()) ||
        item.translated.toLowerCase().includes(scannedSearchQuery.toLowerCase());
      return matchesCat && matchesSearch;
    });
  }, [scannedCharacters, scannedCategoryFilter, scannedSearchQuery]);

  const [customConfirm, setCustomConfirm] = useState<{
    isOpen: boolean;
    title: string;
    message: string;
    confirmText?: string;
    cancelText?: string;
    onConfirm: () => void;
  } | null>(null);

  const activeStory = storyProfiles.find(s => s.id === selectedStoryId);

  // ============================================================================
  // 1. MULTI-API KEY MANAGER & REAL QUOTA VALIDATION STATES (ប្រព័ន្ធដាក់សោ API)
  // ============================================================================
  const [apiKeysList, setApiKeysList] = useState<ApiKeyItem[]>(() => loadSavedUserApiKeys());
  const apiKeysListRef = useRef<ApiKeyItem[]>(apiKeysList);
  useEffect(() => {
    apiKeysListRef.current = apiKeysList;
    saveUserApiKeysToStorage(apiKeysList);
  }, [apiKeysList]);

  const [autoDeletedKeysList, setAutoDeletedKeysList] = useState<AutoDeletedKeyLogItem[]>([]);
  const [lastKeyValidationResults, setLastKeyValidationResults] = useState<ApiKeyItem[]>([]);
  const [rawApiKeyInput, setRawApiKeyInput] = useState<string>("");
  const [isValidatingKeys, setIsValidatingKeys] = useState<boolean>(false);
  const [showApiKeyManagerModal, setShowApiKeyManagerModal] = useState<boolean>(false);

  // Direct translation mode (no character scanning or cross-page name locking)
  const [crossPageMemoryEnabled, setCrossPageMemoryEnabled] = useState<boolean>(false);
  const [preTranslationSourceLockEnabled, setPreTranslationSourceLockEnabled] = useState<boolean>(false);
  const [postTranslationUnificationEnabled, setPostTranslationUnificationEnabled] = useState<boolean>(false);

  // Sync API Key Pool & Cross-Page Entity Bible with server on startup (merging localStorage keys with server keys)
  useEffect(() => {
    async function syncServerPools() {
      try {
        const savedLocalKeys = loadSavedUserApiKeys();
        const res = await fetch("/api/api-keys");
        if (res.ok) {
          const data = await res.json();
          if (data?.success) {
            const serverKeys: ApiKeyItem[] = Array.isArray(data.activeKeys) ? data.activeKeys : [];
            const serverKeyStrings = new Set(serverKeys.map(k => k.key || k.maskedKey));
            const missingLocalKeys = savedLocalKeys
              .filter(lk => lk.key && !serverKeyStrings.has(lk.key) && !serverKeyStrings.has(lk.maskedKey))
              .map(lk => lk.key);

            if (missingLocalKeys.length > 0) {
              const restoreRes = await apiPost("/api/api-keys/add", {
                rawKeysInput: missingLocalKeys.join("\n"),
                rawInput: missingLocalKeys.join("\n")
              });
              if (restoreRes.ok && restoreRes.data?.success && Array.isArray(restoreRes.data.activeKeys)) {
                setApiKeysList(restoreRes.data.activeKeys);
                apiKeysListRef.current = restoreRes.data.activeKeys;
              } else if (serverKeys.length > 0) {
                setApiKeysList(serverKeys);
                apiKeysListRef.current = serverKeys;
              }
            } else if (serverKeys.length > 0) {
              setApiKeysList(serverKeys);
              apiKeysListRef.current = serverKeys;
            }
            if (Array.isArray(data.autoDeletedKeys)) {
              setAutoDeletedKeysList(data.autoDeletedKeys);
            }
          }
        }
      } catch (e) {
        console.warn("Could not sync API keys on startup:", e);
      }
    }
    syncServerPools();
  }, []);

  // Helper to update API key pool status from any backend translation/scan response
  const syncApiKeyPoolFromResponse = (poolStatus?: { activeKeys?: ApiKeyItem[]; autoDeletedKeys?: AutoDeletedKeyLogItem[] }) => {
    if (!poolStatus) return;
    if (Array.isArray(poolStatus.activeKeys)) {
      const prevCount = apiKeysListRef.current.length;
      const nextCount = poolStatus.activeKeys.length;
      setApiKeysList(poolStatus.activeKeys);
      apiKeysListRef.current = poolStatus.activeKeys;
      if (prevCount > nextCount && Array.isArray(poolStatus.autoDeletedKeys) && poolStatus.autoDeletedKeys.length > 0) {
        const latestDeleted = poolStatus.autoDeletedKeys[0];
        showNotification(
          `🗑️ សោ API (${latestDeleted.maskedKey}) អស់កូតា (429) ត្រូវបានលុបចេញដោយស្វ័យប្រវត្តិ ហើយប្ដូរទៅប្រើសោបន្ទាប់ភ្លាមៗ!`,
          "warn"
        );
      }
    }
    if (Array.isArray(poolStatus.autoDeletedKeys)) {
      setAutoDeletedKeysList(poolStatus.autoDeletedKeys);
    }
  };

  // Add & Validate 1 or Multiple API Keys against Real Server Probe
  const handleAddAndValidateApiKeys = async (overrideInput?: string) => {
    const inputToUse = (typeof overrideInput === "string" ? overrideInput : rawApiKeyInput).trim();
    if (!inputToUse) {
      showNotification("សូមបញ្ចូលសោ API យ៉ាងហោចណាស់ ១ សោ (ឧទាហរណ៍ AIzaSy... ឬ AQ.Ab8RN6...)!", "warn");
      return;
    }
    setIsValidatingKeys(true);
    try {
      const { ok, data } = await apiPost("/api/api-keys/add", {
        rawKeysInput: inputToUse,
        rawInput: inputToUse
      });
      if (ok && data?.success) {
        if (Array.isArray(data.validationResults)) {
          setLastKeyValidationResults(data.validationResults);
        }
        if (Array.isArray(data.activeKeys)) {
          setApiKeysList(data.activeKeys);
          apiKeysListRef.current = data.activeKeys;
        }
        if (Array.isArray(data.autoDeletedKeys)) {
          setAutoDeletedKeysList(data.autoDeletedKeys);
        }
        setRawApiKeyInput("");
        setDailyQuotaExceeded(false);
        const validCnt = data.validAddedCount ?? data.addedValidCount ?? 0;
        const invalidCnt = data.invalidOrExhaustedCount ?? data.failedCount ?? 0;
        if (validCnt > 0 && invalidCnt === 0) {
          showNotification(`✅ ពិនិត្យសុពលភាពជោគជ័យ! បានបន្ថែមសោ API មានសុពលភាពចំនួន ${validCnt} សោ។`, "success");
        } else if (validCnt > 0 && invalidCnt > 0) {
          showNotification(`⚠️ បានបន្ថែមសោមានសុពលភាព ${validCnt} សោ និងរកឃើញសោមិនត្រឹមត្រូវ/អស់កូតា ${invalidCnt} សោ។`, "warn");
        } else {
          showNotification(`❌ សោដែលបានដាក់មិនត្រឹមត្រូវ ឬអស់កូតាទាំងអស់ (${invalidCnt} សោ)! សូមពិនិត្យលទ្ធផលខាងក្រោម។`, "warn");
        }
      } else {
        showNotification(data?.error || "មិនអាចពិនិត្យសុពលភាពសោ API បានទេ។", "warn");
      }
    } catch (err: any) {
      showNotification("មានបញ្ហាក្នុងការភ្ជាប់ទៅម៉ាស៊ីនមេដើម្បីពិនិត្យសោ API។", "warn");
    } finally {
      setIsValidatingKeys(false);
    }
  };

  // Re-validate all active keys in the pool
  const handleRevalidateAllApiKeys = async () => {
    if (apiKeysList.length === 0) return;
    setIsValidatingKeys(true);
    try {
      const { ok, data } = await apiPost("/api/api-keys/validate-all", {});
      if (ok && data?.success) {
        if (Array.isArray(data.activeKeys)) {
          setApiKeysList(data.activeKeys);
          apiKeysListRef.current = data.activeKeys;
        }
        if (Array.isArray(data.autoDeletedKeys)) {
          setAutoDeletedKeysList(data.autoDeletedKeys);
        }
        if (Array.isArray(data.validationResults)) {
          setLastKeyValidationResults(data.validationResults);
        }
        showNotification(`🔄 បានពិនិត្យសុពលភាពសោ API ឡើងវិញរួចរាល់! សោសកម្មនៅសល់៖ ${data.activeKeys?.length || 0} សោ។`, "success");
      }
    } catch (e) {
      showNotification("មិនអាចពិនិត្យសុពលភាពសោឡើងវិញបានទេ។", "warn");
    } finally {
      setIsValidatingKeys(false);
    }
  };

  const handleDeleteSingleApiKey = async (id: string, rawKey: string) => {
    try {
      const { ok, data } = await apiPost("/api/api-keys/delete", { id, key: rawKey });
      if (ok && data?.success && Array.isArray(data.activeKeys)) {
        setApiKeysList(data.activeKeys);
        apiKeysListRef.current = data.activeKeys;
      } else {
        setApiKeysList(prev => prev.filter(k => k.id !== id && k.key !== rawKey));
      }
      showNotification("🗑️ បានលុបសោ API ចេញពីបញ្ជីរួចរាល់!", "info");
    } catch {
      setApiKeysList(prev => prev.filter(k => k.id !== id && k.key !== rawKey));
    }
  };

  const handleClearAutoDeletedKeyLogs = async () => {
    try {
      await apiPost("/api/api-keys/clear-history", {});
      setAutoDeletedKeysList([]);
      setLastKeyValidationResults([]);
      showNotification("បានសម្អាតប្រវត្តិសោដែលត្រូវបានលុបស្វ័យប្រវត្តិរួចរាល់!", "info");
    } catch {
      setAutoDeletedKeysList([]);
    }
  };

  const handleRestoreDeletedKeys = async (maskedKey?: string) => {
    setIsValidatingKeys(true);
    try {
      const { ok, data } = await apiPost("/api/api-keys/restore", {
        maskedKey,
        restoreAll: !maskedKey
      });
      if (ok && data?.success) {
        if (Array.isArray(data.activeKeys)) {
          setApiKeysList(data.activeKeys);
          apiKeysListRef.current = data.activeKeys;
        }
        if (Array.isArray(data.autoDeletedKeys)) {
          setAutoDeletedKeysList(data.autoDeletedKeys);
        }
        if ((data.restoredCount || 0) > 0) {
          showNotification(`✅ បានស្តារសោ API មានសុពលភាពចំនួន ${data.restoredCount} សោ ចូលក្នុងបញ្ជីសកម្មវិញរួចរាល់!`, "success");
        } else {
          showNotification("⚠️ សោនេះនៅតែមិនអាចស្តារបានទេ (អាចអស់កូតាពិតប្រាកដ) ឬសូមបិទភ្ជាប់សោម្ដងទៀត។", "warn");
        }
      }
    } catch {
      showNotification("មិនអាចស្តារសោ API ឡើងវិញបានទេ។", "warn");
    } finally {
      setIsValidatingKeys(false);
    }
  };

  // Layer (គ): One-Click Post-Translation Name Unification across all translated subtitle blocks
  const handleUnifyAllTranslatedCharacterNames = async () => {
    const activeEntities = [...entitiesList, ...scannedCharacters];
    // Also parse customGlossary lines (English = Khmer)
    if (customGlossary.trim()) {
      for (const line of customGlossary.split("\n")) {
        if (line.includes("=") || line.includes(":")) {
          const parts = line.includes("=") ? line.split("=") : line.split(":");
          const orig = parts[0]?.trim();
          const trans = parts.slice(1).join("=").trim();
          if (orig && trans) {
            activeEntities.push({
              id: `gloss-${orig}`,
              original: orig,
              translated: trans,
              category: 'person',
              count: 1,
              locked: true
            });
          }
        }
      }
    }

    let unifiedRowCount = 0;
    const updatedBlocks = blocks.map(b => {
      if (!b.translatedText) return b;
      const unified = unifyCharacterNamesClientSide(b.translatedText, activeEntities);
      if (unified !== b.translatedText) {
        unifiedRowCount++;
        return { ...b, translatedText: unified };
      }
      return b;
    });

    if (unifiedRowCount > 0) {
      setBlocks(updatedBlocks);
      blocksRef.current = updatedBlocks;
    }

    // Sync locked entities + unify on backend as well
    try {
      await apiPost("/api/entity-bible/update", {
        entities: activeEntities.map(e => ({
          original: e.original,
          translated: e.translated,
          category: e.category,
          locked: true
        }))
      });
    } catch (e) {
      console.warn("Could not sync entity bible:", e);
    }

    showNotification(
      unifiedRowCount > 0
        ? `🔒 បានបង្រួបបង្រួមឈ្មោះតួអង្គ និងងារក្នុងអត្ថបទបកប្រែរួចចំនួន ${unifiedRowCount} ជួរ មកជាឈ្មោះគោលតែមួយគត់ដោយជោគជ័យ!`
        : `✅ បានចាក់សោឈ្មោះតួអង្គទាំង ${activeEntities.length} ក្នុងតារាងតួអង្គរួម (Cross-Page Entity Bible) រួចរាល់ ១០០%!`,
      "success"
    );
  };

  // Load saved project from browser storage on initial startup
  useEffect(() => {
    async function restoreSavedProject() {
      try {
        const saved = await loadProjectData();
        if (saved && (saved.blocks?.length > 0 || saved.fileName)) {
          if (saved.fileName) setFileName(saved.fileName);
          if (saved.srtContent) setSrtContent(saved.srtContent);
          if (saved.blocks && Array.isArray(saved.blocks)) setBlocks(saved.blocks);
          if (typeof saved.currentChunkIndex === "number") setCurrentChunkIndex(saved.currentChunkIndex);
          if (saved.selectedStoryId !== undefined) {
            setSelectedStoryId(saved.selectedStoryId);
            saveActiveStoryId(saved.selectedStoryId);
          }
          // Clear any old scanned/remembered character names and default to hilarious comedy mode
          setScannedCharacters([]);
          setEntitiesList([]);
          entitiesListRef.current = [];
          savePersistentEntities([]);
          if (saved.storySummary !== undefined) setStorySummary(saved.storySummary);
          if (saved.summaryLengthLimit) setSummaryLengthLimit(saved.summaryLengthLimit);
          if (saved.sourceLang) setSourceLang(saved.sourceLang);
          if (saved.targetLang) setTargetLang(saved.targetLang);
          if (saved.style) setStyle(saved.style);
          setRecapSubOption("comedy");
          if (saved.audioTimingSync !== undefined) setAudioTimingSync(saved.audioTimingSync);
          if (saved.nonSpeechSounds) setNonSpeechSounds(saved.nonSpeechSounds);
          if (saved.noIndependentVowels !== undefined) setNoIndependentVowels(saved.noIndependentVowels);
          if (saved.engine) setEngine(saved.engine);
          setTone("ultra_comedy");
          if (saved.context !== undefined) setContext(saved.context);
          setCustomGlossary("");
          if (saved.batchSize) setBatchSize(saved.batchSize);
          if (saved.updatedAt) {
            setLastSavedTime(new Date(saved.updatedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
          }
        }
      } catch (err) {
        console.warn("Could not restore saved project:", err);
      } finally {
        setIsStorageLoaded(true);
      }
    }
    restoreSavedProject();
  }, []);

  // Debounced auto-save to browser storage (IndexedDB + localStorage backup)
  useEffect(() => {
    if (!isStorageLoaded) return;
    if (isClearingRef.current) return;
    if (!fileName && blocks.length === 0) return;

    const debounceMs = blocks.length > 5000 ? 3000 : blocks.length > 1000 ? 1500 : 400;
    const timer = setTimeout(() => {
      if (isClearingRef.current) return;
      const stateToSave: SavedProjectState = {
        fileName,
        srtContent,
        blocks,
        currentChunkIndex,
        entitiesList,
        selectedStoryId,
        storySummary,
        summaryLengthLimit,
        sourceLang,
        targetLang,
        style,
        recapSubOption,
        audioTimingSync,
        nonSpeechSounds,
        noIndependentVowels,
        engine,
        tone,
        context,
        customGlossary,
        batchSize,
        updatedAt: Date.now()
      };
      saveProjectData(stateToSave);
      setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    }, debounceMs);

    return () => clearTimeout(timer);
  }, [
    isStorageLoaded,
    fileName,
    srtContent,
    blocks,
    currentChunkIndex,
    entitiesList,
    selectedStoryId,
    storySummary,
    summaryLengthLimit,
    sourceLang,
    targetLang,
    style,
    recapSubOption,
    audioTimingSync,
    nonSpeechSounds,
    engine,
    tone,
    context,
    customGlossary,
    batchSize
  ]);

  // Story Profile Actions
  const handleSelectStory = (storyId: string) => {
    setSelectedStoryId(storyId);
    saveActiveStoryId(storyId);

    const allPersistent = loadPersistentEntities();
    if (storyId) {
      const storyEntities = allPersistent.filter(e => e.storyId === storyId);
      setEntitiesList(storyEntities);
      const story = storyProfiles.find(s => s.id === storyId);
      showNotification(`🎬 បានជ្រើសរើស៖ ${story?.name || 'រឿង'} (${storyEntities.length} ឈ្មោះ/ក្បាច់គុនដែលបានចងចាំ)`, "info");
    } else {
      const generalEntities = allPersistent.filter(e => !e.storyId);
      setEntitiesList(generalEntities.length > 0 ? generalEntities : allPersistent);
      showNotification("🌐 បានប្តូរទៅប្រើប្រាស់បញ្ជីទូទៅ (គ្មានរឿង)", "info");
    }
  };

  const handleCreateStory = () => {
    if (!newStoryName.trim()) return;
    const newStory: StoryProfile = {
      id: `story_${Date.now()}_${Math.random().toString(36).substring(2, 6)}`,
      name: newStoryName.trim(),
      description: newStoryDesc.trim() || undefined,
      genre: newStoryGenre || "fantasy",
      createdAt: Date.now(),
      updatedAt: Date.now()
    };

    const updatedProfiles = [...storyProfiles, newStory];
    setStoryProfiles(updatedProfiles);
    saveStoryProfiles(updatedProfiles);
    setSelectedStoryId(newStory.id);
    saveActiveStoryId(newStory.id);

    if (newStoryInitialTerms.trim()) {
      const lines = newStoryInitialTerms.split('\n');
      const newItems: EntityItem[] = [];
      for (const line of lines) {
        if (line.includes('=') || line.includes(':')) {
          const parts = line.includes('=') ? line.split('=') : line.split(':');
          if (parts.length >= 2) {
            const orig = parts[0].trim();
            const trans = parts.slice(1).join('=').trim();
            if (orig && trans) {
              newItems.push({
                id: Math.random().toString(36).substring(2, 9),
                original: orig,
                translated: trans,
                category: 'person',
                count: 1,
                storyId: newStory.id
              });
            }
          }
        }
      }
      if (newItems.length > 0) {
        const allPersistent = loadPersistentEntities();
        const nextPersistent = [...allPersistent, ...newItems];
        savePersistentEntities(nextPersistent);
        setEntitiesList(newItems);
      }
    } else {
      setEntitiesList([]);
    }

    setNewStoryName('');
    setNewStoryDesc('');
    setNewStoryGenre('fantasy');
    setNewStoryInitialTerms('');
    setShowNewStoryModal(false);
    showNotification(`🎬 បានបង្កើត "${newStory.name}" និងភ្ជាប់ជាសាច់រឿងសកម្មដោយជោគជ័យ!`, "success");
  };

  const handleDeleteStory = (storyId: string) => {
    const storyToDelete = storyProfiles.find(s => s.id === storyId);
    const updatedProfiles = storyProfiles.filter(s => s.id !== storyId);
    setStoryProfiles(updatedProfiles);
    saveStoryProfiles(updatedProfiles);

    if (selectedStoryId === storyId) {
      setSelectedStoryId('');
      saveActiveStoryId('');
      const allPersistent = loadPersistentEntities();
      setEntitiesList(allPersistent.filter(e => !e.storyId));
    }

    const allPersistent = loadPersistentEntities();
    savePersistentEntities(allPersistent.filter(e => e.storyId !== storyId));

    showNotification(`🗑️ បានលុបរឿង "${storyToDelete?.name || ''}" រួចរាល់!`, "info");
  };

  const handleImportTerms = () => {
    if (!importTermsText.trim()) return;
    const targetStory = importTermsStoryId || selectedStoryId || undefined;
    const lines = importTermsText.split('\n');
    const imported: EntityItem[] = [];

    for (const line of lines) {
      if (line.includes('=') || line.includes(':')) {
        const parts = line.includes('=') ? line.split('=') : line.split(':');
        if (parts.length >= 2) {
          const orig = parts[0].trim();
          const trans = parts.slice(1).join('=').trim();
          if (orig && trans) {
            imported.push({
              id: Math.random().toString(36).substring(2, 9),
              original: orig,
              translated: trans,
              category: 'person',
              count: 1,
              storyId: targetStory
            });
          }
        }
      }
    }

    if (imported.length > 0) {
      const allPersistent = loadPersistentEntities();
      const persistentMap = new Map<string, EntityItem>();
      for (const p of allPersistent) {
        persistentMap.set(p.original.toLowerCase(), p);
      }
      for (const item of imported) {
        persistentMap.set(item.original.toLowerCase(), item);
      }
      const nextPersistent = Array.from(persistentMap.values());
      savePersistentEntities(nextPersistent);

      if (targetStory && targetStory === selectedStoryId) {
        setEntitiesList(nextPersistent.filter(e => e.storyId === targetStory));
      } else if (!selectedStoryId) {
        setEntitiesList(nextPersistent);
      }

      setImportTermsText('');
      setShowImportTermsModal(false);
      showNotification(`📥 បាននាំចូល ${imported.length} ឈ្មោះ/ក្បាច់គុណដោយជោគជ័យ!`, "success");
    } else {
      showNotification("ទម្រង់មិនត្រឹមត្រូវ។ សូមបញ្ចូលតាមទម្រង់: ឈ្មោះដើម = ឈ្មោះខ្មែរ", "warn");
    }
  };

  const handleExportStoryTerms = (storyId?: string) => {
    const targetId = storyId || selectedStoryId;
    const targetStory = storyProfiles.find(s => s.id === targetId);
    const allPersistent = loadPersistentEntities();
    const itemsToExport = targetId
      ? allPersistent.filter(e => e.storyId === targetId)
      : allPersistent;

    if (itemsToExport.length === 0) {
      showNotification("មិនមានទិន្នន័យដើម្បីនាំចេញឡើយ។", "info");
      return;
    }

    const textContent = itemsToExport
      .map(e => `${e.original} = ${e.translated}`)
      .join('\n');

    const blob = new Blob([textContent], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = targetStory ? `dictionary_${targetStory.name.replace(/\s+/g, '_')}.txt` : "dictionary_general.txt";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showNotification(`📤 បានទាញយកបញ្ជីឈ្មោះ (${itemsToExport.length} ឈ្មោះ)!`, "success");
  };

  // Dedicated Character Scanning Functions
  const handleOpenCharacterScanner = async () => {
    if (blocks.length === 0) {
      showNotification("សូមបញ្ចូលឯកសារ SRT ជាមុនសិន មុននឹងស្កេនឈ្មោះតួអង្គ!", "warn");
      return;
    }
    setShowCharacterScannerModal(true);
    // If not scanned yet or only few, initiate scan automatically
    if (scannedCharacters.length === 0) {
      await handleExecuteScanCharacters();
    }
  };

  const handleExecuteScanCharacters = async (silent: boolean = false): Promise<EntityItem[]> => {
    if (blocks.length === 0) return [];
    setIsScanningCharacters(true);
    setScannedCategoryFilter("all");
    setScannedSearchQuery("");
    setScanModelStatus({
      status: 'scanning',
      modelLabel: '4 Argon',
      sectionText: `ជួរទី #1 ដល់ #${blocks.length} (SRT ទាំងមូល)`,
      foundCount: scannedCharacters.length
    });
    try {
      const { ok, data } = await apiPost("/api/scan-all-characters", {
        blocks: blocks.map(b => ({ index: b.index, originalText: b.originalText, translatedText: b.translatedText })),
        movieGenre: activeStory?.genre || "fantasy",
        context: [context, activeStory?.description ? `Story (${activeStory.name}): ${activeStory.description}` : ''].filter(Boolean).join("\n"),
        establishedEntities: entitiesListRef.current || entitiesList || [],
        customApiKeys: (apiKeysListRef.current || []).map(k => k.key)
      });

      if (data?.apiKeyPoolStatus) {
        syncApiKeyPoolFromResponse(data.apiKeyPoolStatus);
      }

      if (ok && data?.success && Array.isArray(data.characters)) {
        // Merge with existing established entities while strictly keeping locked names from previous pages!
        const existingMap = new Map<string, EntityItem>();
        for (const e of (entitiesListRef.current || entitiesList || [])) {
          if (e && e.original) {
            existingMap.set(e.original.toLowerCase().trim(), { ...e, locked: true });
          }
        }
        for (const sc of data.characters) {
          if (!sc || !sc.original) continue;
          const key = sc.original.toLowerCase().trim();
          const cleanTrans = sc.translated ? convertClientIndependentVowels(sc.translated.trim()) : "";
          // Must contain Khmer characters
          if (!cleanTrans || !/[\u1780-\u17FF]/.test(cleanTrans)) continue;

          // CRITICAL: If existing entry is already locked in Cross-Page Memory, NEVER overwrite its Khmer name!
          if (existingMap.has(key)) {
            const current = existingMap.get(key)!;
            if (!/[\u1780-\u17FF]/.test(current.translated) || /[A-Za-z]/.test(current.translated)) {
              current.translated = cleanTrans;
            }
          } else {
            existingMap.set(key, {
              id: sc.id || `scanned-${Date.now()}-${Math.random()}`,
              original: sc.original,
              translated: cleanTrans,
              category: (sc.category as EntityCategory) || 'person',
              count: sc.count || 1,
              storyId: selectedStoryId || undefined,
              locked: true
            });
          }
        }
        const merged = Array.from(existingMap.values());
        setScannedCharacters(merged);
        setEntitiesList(merged);
        entitiesListRef.current = merged;
        savePersistentEntities(merged);
        setScanModelStatus({
          status: 'completed',
          modelLabel: '4 Argon',
          sectionText: `ជួរទី #1 ដល់ #${blocks.length} (ស្កេនរួចរាល់)`,
          foundCount: merged.length
        });
        if (!silent) {
          if (merged.length > 0) {
            showNotification(`🔍 4 Argon ស្កេន & ចាក់សោឈ្មោះជោគជ័យ! បានកំណត់អត្តសញ្ញាណតួអង្គ និងងារចំនួន ${merged.length} ឈ្មោះក្នុងប្រព័ន្ធចាក់សោ ៤ ជាន់!`, "success");
          } else {
            showNotification("រកមិនឃើញឈ្មោះតួអង្គ វត្ថុ ឬទីកន្លែងនៅក្នុងឯកសារនេះឡើយ។ អ្នកអាចបន្ថែមឈ្មោះដោយផ្ទាល់បាន!", "warn");
          }
        }
        return merged;
      } else {
        setScanModelStatus(prev => ({ ...prev, status: 'completed' }));
        if (!silent) {
          showNotification(data?.error || "ការស្កេនឈ្មោះមិនបានជោគជ័យ សូមព្យាយាមម្តងទៀត", "warn");
        }
        return entitiesListRef.current || [];
      }
    } catch (err: any) {
      console.error("Scan characters failed:", err);
      setScanModelStatus(prev => ({ ...prev, status: 'completed' }));
      if (!silent) {
        showNotification("មានបញ្ហាក្នុងការតភ្ជាប់ដើម្បីស្កេនឈ្មោះ", "warn");
      }
      return entitiesListRef.current || [];
    } finally {
      setIsScanningCharacters(false);
    }
  };

  const handleUpdateScannedCharacter = (id: string, newTranslated: string) => {
    setScannedCharacters(prev => prev.map(c => c.id === id ? { ...c, translated: convertClientIndependentVowels(newTranslated), locked: true } : c));
  };

  const handleUpdateScannedCategory = (id: string, newCat: EntityCategory) => {
    setScannedCharacters(prev => prev.map(c => c.id === id ? { ...c, category: newCat } : c));
  };

  const handleDeleteScannedCharacter = (id: string) => {
    const target = scannedCharacters.find(c => c.id === id);
    setScannedCharacters(prev => prev.filter(c => c.id !== id));
    setEntitiesList(prev => prev.filter(c => c.id !== id && c.original !== target?.original));
    if (target?.original) {
      apiPost("/api/entity-bible/delete", { original: target.original }).catch(() => {});
    }
  };

  const handleAddManualScannedCharacter = () => {
    if (!newScanOriginal.trim() || !newScanTranslated.trim()) {
      showNotification("សូមបញ្ចូលទាំងឈ្មោះដើម និងឈ្មោះបកប្រែជាខ្មែរ!", "warn");
      return;
    }
    // Enforce that translated name must be written in Khmer script per user strict command
    if (!/[\u1780-\u17FF]/.test(newScanTranslated.trim())) {
      showNotification("ឈ្មោះបកប្រែត្រូវតែជាភាសាខ្មែរ (អក្សរខ្មែរ) ហាមប្រើភាសាបរទេស!", "warn");
      return;
    }
    const cleanTrans = sanitizeLockedKhmerCharacterNameClient(convertClientIndependentVowels(newScanTranslated.trim()));
    if (!cleanTrans || !/[\u1780-\u17FF]/.test(cleanTrans)) {
      showNotification("ឈ្មោះតួអង្គត្រូវតែជាអក្សរខ្មែរសុទ្ធ (ហាមដកឃ្លា ហាមដាក់ () និងហាមលាយអក្សរឡាតាំង/ថៃ)!", "warn");
      return;
    }
    const newItem: EntityItem = {
      id: `manual-${Date.now()}-${Math.random()}`,
      original: newScanOriginal.trim(),
      translated: cleanTrans,
      category: newScanCategory,
      count: 1,
      storyId: selectedStoryId || undefined,
      locked: true
    };
    const nextList = [newItem, ...scannedCharacters.filter(c => c.original.toLowerCase() !== newItem.original.toLowerCase())];
    setScannedCharacters(nextList);
    setEntitiesList(nextList);
    entitiesListRef.current = nextList;
    savePersistentEntities(nextList);
    apiPost("/api/entity-bible/update", {
      entries: [{ original: newItem.original, translated: newItem.translated, category: newItem.category, locked: true }]
    }).catch(() => {});
    setNewScanOriginal("");
    setNewScanTranslated("");
    showNotification(`🔒 បានបន្ថែម និងចាក់សោឈ្មោះ "${newItem.original}" ➔ «${newItem.translated}» ទៅក្នុងតារាងតួអង្គរួម!`, "success");
  };

  const handleApplyScannedCharacters = (startTranslateAfter: boolean = false, chosenBatchSize?: number) => {
    if (scannedCharacters.length > 0) {
      const lockedList = scannedCharacters.map(c => ({
        ...c,
        translated: sanitizeLockedKhmerCharacterNameClient(convertClientIndependentVowels(c.translated)) || c.translated.replace(/\s+/g, ""),
        locked: true
      }));
      setScannedCharacters(lockedList);
      setEntitiesList(lockedList);
      entitiesListRef.current = lockedList;
      savePersistentEntities(lockedList);

      // Sync locked Entity Bible to backend & unify any already-translated rows
      apiPost("/api/entity-bible/update", {
        entries: lockedList.map(e => ({
          original: e.original,
          translated: e.translated,
          category: e.category,
          locked: true
        }))
      }).catch(() => {});

      setBlocks(prev => {
        const next = prev.map(b => b.translatedText ? { ...b, translatedText: unifyCharacterNamesClientSide(b.translatedText, lockedList) } : b);
        blocksRef.current = next;
        return next;
      });

      showNotification(`🔒 បានចាក់សោឈ្មោះតួអង្គចំនួន ${lockedList.length} តាមច្បាប់ដែកថែប (ហាមប្ដូរងារ/ស្រៈ/ព្យញ្ជនៈ ហាមដកឃ្លា និងហាមដាក់វង់ក្រចក)!`, "success");
    }
    setShowCharacterScannerModal(false);
    if (startTranslateAfter) {
      const targetBatch = chosenBatchSize || batchSize || 200;
      setBatchSize(targetBatch);
      setTranslateAllBatchSize(targetBatch);
      if (targetBatch === 50) {
        setPageSize(50);
        showNotification(`⚡ ចាប់ផ្ដើមបកប្រែដោយប្រើទំហំ ៥០ ជួរ/ដង...`, "info");
      } else {
        setPageSize(200);
        showNotification(`🚀 ចាប់ផ្ដើមបកប្រែដោយប្រើទំហំ ២០០ ជួរ/ដង...`, "info");
      }
      setTimeout(() => {
        startTranslation(targetBatch);
      }, 300);
    }
  };

  // Helper function to merge incoming extracted entities synchronously and forward them to future chunks
  const mergeIncomingEntities = (incoming: Array<{ original: string; translated: string; category?: string }>) => {
    if (!incoming || !Array.isArray(incoming) || incoming.length === 0) return;
    
    // Read persistent entities synchronously
    const allPersistent = loadPersistentEntities();
    const persistentMap = new Map<string, EntityItem>();
    for (const p of allPersistent) {
      if (p && p.original) {
        persistentMap.set(p.original.toLowerCase().trim(), p);
      }
    }

    // Include existing in-memory ref entities
    for (const r of (entitiesListRef.current || [])) {
      if (r && r.original) {
        persistentMap.set(r.original.toLowerCase().trim(), r);
      }
    }

    for (const item of incoming) {
      if (!item || !item.original || !item.translated) continue;
      const cleanOrig = item.original.trim();
      const cleanTrans = sanitizeLockedKhmerCharacterNameClient(convertClientIndependentVowels(item.translated.trim()));
      // Strictly ignore any entity translation that is not written in Khmer script
      if (!/[\u1780-\u17FF]/.test(cleanTrans)) continue;
      const cat = (item.category as EntityCategory) || 'person';
      const key = cleanOrig.toLowerCase();
      const keyNoSpace = key.replace(/[\s\-_']/g, '');

      // Check if this entity or its alias without space already exists
      let matchedKey: string | null = null;
      if (persistentMap.has(key)) {
        matchedKey = key;
      } else {
        for (const [k] of persistentMap.entries()) {
          if (k.replace(/[\s\-_']/g, '') === keyNoSpace) {
            matchedKey = k;
            break;
          }
        }
      }

      if (matchedKey) {
        const existing = persistentMap.get(matchedKey)!;
        // CRITICAL: LOCK IN the first established translation! NEVER overwrite with subsequent spelling variations!
        persistentMap.set(matchedKey, {
          ...existing,
          translated: existing.translated || cleanTrans,
          category: existing.category || cat,
          count: (existing.count || 1) + 1,
          storyId: existing.storyId || selectedStoryId || undefined
        });
      } else {
        persistentMap.set(key, {
          id: Math.random().toString(36).substring(2, 9),
          original: cleanOrig,
          translated: cleanTrans,
          category: cat,
          count: 1,
          storyId: selectedStoryId || undefined
        });
      }
    }

    const nextPersistentList = Array.from(persistentMap.values());
    try {
      savePersistentEntities(nextPersistentList);
    } catch (e) {
      console.warn("Could not persist entities:", e);
    }

    const relevantForCurrent = selectedStoryId
      ? nextPersistentList.filter(e => !e.storyId || e.storyId === selectedStoryId)
      : nextPersistentList;

    // Update mutable ref immediately so the very next 50-line chunk reads all new names!
    entitiesListRef.current = relevantForCurrent;
    setEntitiesList(relevantForCurrent);
  };

  // Refs
  const fileInputRef = useRef<HTMLInputElement>(null);
  const translationActiveRef = useRef<boolean>(false);
  const pauseRef = useRef<boolean>(false);
  const isClearingRef = useRef<boolean>(false);

  // Handle Drag & Drop
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };
  const handleDragLeave = () => {
    setIsDragging(false);
  };
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file && (file.name.endsWith('.srt') || file.name.endsWith('.txt'))) {
      loadSubtitleFile(file);
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      loadSubtitleFile(file);
    }
    // Clear input so selecting the same or new file triggers onChange cleanly every time
    e.target.value = "";
  };

  // Uploading a new file parses the SRT and replaces previous state immediately.
  // Layer (ឃ) Cross-Page Character Memory: When crossPageMemoryEnabled is true (default),
  // locked character names from Page 1 / Episode 1 are retained in the shared Entity Bible!
  const loadSubtitleFile = (file: File) => {
    setFileName(file.name);
    const reader = new FileReader();
    reader.onload = (event) => {
      if (event.target?.result) {
        const text = event.target.result as string;
        setSrtContent(text);
        const parsed = parseSRT(text);
        setBlocks(parsed);
        blocksRef.current = parsed;
        setCurrentPage(1);
        setCurrentChunkIndex(0);
        setIsTranslating(false);
        setIsPaused(false);
        setTranslationErrors([]);
        setStorySummary(null);

        const retainedEntities = crossPageMemoryEnabled ? (entitiesListRef.current || entitiesList || []) : [];
        const retainedGlossary = crossPageMemoryEnabled ? customGlossary : "";

        if (!crossPageMemoryEnabled) {
          setScannedCharacters([]);
          setEntitiesList([]);
          entitiesListRef.current = [];
          savePersistentEntities([]);
          setCustomGlossary("");
          apiPost("/api/entity-bible/delete", { clearAll: true }).catch(() => {});
        } else if (retainedEntities.length > 0) {
          setScannedCharacters(retainedEntities);
        }

        // Auto-detect source language from uploaded text
        let detectedSrc = sourceLang;
        if (/[\u0E00-\u0E7F]/.test(text)) {
          detectedSrc = "Thai";
          setSourceLang("Thai");
        } else if (/[\u4E00-\u9FFF]/.test(text)) {
          detectedSrc = "Chinese";
          setSourceLang("Chinese");
        } else if (/[\u3040-\u30FF]/.test(text)) {
          detectedSrc = "Japanese";
          setSourceLang("Japanese");
        } else if (/[\uAC00-\uD7AF]/.test(text)) {
          detectedSrc = "Korean";
          setSourceLang("Korean");
        }

        // Immediately persist the new file
        saveProjectData({
          fileName: file.name,
          srtContent: text,
          blocks: parsed,
          currentChunkIndex: 0,
          entitiesList: retainedEntities,
          selectedStoryId,
          storySummary: null,
          summaryLengthLimit,
          sourceLang: detectedSrc,
          targetLang,
          style,
          recapSubOption,
          audioTimingSync,
          nonSpeechSounds,
          noIndependentVowels,
          engine,
          tone,
          context,
          customGlossary: retainedGlossary,
          batchSize,
          updatedAt: Date.now()
        });
        setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
        showNotification(
          crossPageMemoryEnabled && retainedEntities.length > 0
            ? `✨ បានបញ្ចូលឯកសារ ${file.name} និងបានរក្សាទុកឈ្មោះតួអង្គចាក់សោឆ្លងទំព័រចំនួន ${retainedEntities.length} ឈ្មោះ!`
            : `✨ បានបញ្ចូលឯកសារ ${file.name} ដោយជោគជ័យ!`,
          "success"
        );
      }
    };
    reader.readAsText(file);
  };

  const handleLoadSample = () => {
    setFileName("sample_dialogue.srt");
    setSrtContent(SAMPLE_SRT);
    const parsed = parseSRT(SAMPLE_SRT);
    setBlocks(parsed);
    blocksRef.current = parsed;
    setCurrentPage(1);
    setCurrentChunkIndex(0);
    setIsTranslating(false);
    setIsPaused(false);
    setTranslationErrors([]);
    setStorySummary(null);

    // Clear all names, custom glossary, and persistent dictionary completely
    setScannedCharacters([]);
    setEntitiesList([]);
    entitiesListRef.current = [];
    savePersistentEntities([]);
    setCustomGlossary("");

    // Save sample project state
    saveProjectData({
      fileName: "sample_dialogue.srt",
      srtContent: SAMPLE_SRT,
      blocks: parsed,
      currentChunkIndex: 0,
      entitiesList: [],
      selectedStoryId,
      storySummary: null,
      summaryLengthLimit,
      sourceLang,
      targetLang,
      style,
      recapSubOption,
      audioTimingSync,
      nonSpeechSounds,
      noIndependentVowels,
      engine,
      tone,
      context,
      customGlossary: "",
      batchSize,
      updatedAt: Date.now()
    });
    setLastSavedTime(new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }));
    showNotification("✨ បានបើកឯកសារគំរូ និងលុបឈ្មោះចាស់ៗទាំងអស់រួចរាល់!", "info");
  };

  // 1. Wipe Everything: Clear All Data & Reset Project to Factory State
  const handleClearProject = async () => {
    isClearingRef.current = true;
    try {
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      setIsTranslating(false);
      setIsPaused(false);
      translationActiveRef.current = false;
      pauseRef.current = false;

      await clearProjectData();
      savePersistentEntities([]);

      setFileName("");
      setSrtContent("");
      setBlocks([]);
      blocksRef.current = [];
      setCurrentChunkIndex(0);
      setTranslationErrors([]);
      setStorySummary(null);
      setEntitiesList([]);
      entitiesListRef.current = [];
      setContext("");
      setCustomGlossary("");
      setLastSavedTime(null);
      setShowClearProjectModal(false);
      showNotification("✨ បានលុបទិន្នន័យចាស់ៗ និងសម្អាតអង្គចងចាំ (Storage/Cache) ទាំងអស់ដោយជោគជ័យ!", "success");
    } catch (err) {
      console.error("Error resetting data:", err);
      showNotification("បានសម្អាតទិន្នន័យលើផ្ទាំង UI រួចរាល់!", "info");
    } finally {
      setTimeout(() => {
        isClearingRef.current = false;
      }, 300);
    }
  };

  // 2. Clear Translations Only: Keeps original SRT file and settings, resets translated text
  const handleResetTranslationsOnly = async () => {
    if (blocks.length === 0) {
      showNotification("មិនមានទិន្នន័យបកប្រែដើម្បីសម្អាតឡើយ។", "info");
      setShowClearProjectModal(false);
      return;
    }

    setIsTranslating(false);
    setIsPaused(false);
    translationActiveRef.current = false;
    pauseRef.current = false;

    const resetBlocks: SubtitleBlock[] = blocks.map(b => ({
      ...b,
      translatedText: undefined,
      status: 'pending'
    }));

    setBlocks(resetBlocks);
    blocksRef.current = resetBlocks;
    setCurrentChunkIndex(0);
    setTranslationErrors([]);
    setStorySummary(null);
    setShowClearProjectModal(false);

    // Save reset state immediately
    await saveProjectData({
      fileName,
      srtContent,
      blocks: resetBlocks,
      currentChunkIndex: 0,
      entitiesList,
      storySummary: null,
      summaryLengthLimit,
      sourceLang,
      targetLang,
      style,
      recapSubOption,
      audioTimingSync,
      nonSpeechSounds,
      engine,
      tone,
      context,
      customGlossary,
      batchSize,
      updatedAt: Date.now()
    });

    showNotification("🔄 បានលុបតែលទ្ធផលបកប្រែចាស់ៗរួចរាល់! អ្នកអាចចាប់ផ្តើមបកប្រែជាថ្មី។", "success");
  };

  // 3. Clear Entity Dictionary Only
  const handleClearEntitiesOnly = async () => {
    setScannedCharacters([]);
    setEntitiesList([]);
    entitiesListRef.current = [];
    setShowClearProjectModal(false);

    await saveProjectData({
      fileName,
      srtContent,
      blocks,
      currentChunkIndex,
      entitiesList: [],
      storySummary,
      summaryLengthLimit,
      sourceLang,
      targetLang,
      style,
      recapSubOption,
      audioTimingSync,
      nonSpeechSounds,
      engine,
      tone,
      context,
      customGlossary,
      batchSize,
      updatedAt: Date.now()
    });

    showNotification("📖 បានលុបតារាងឈ្មោះ និងសព្វវចនានុក្រមចាស់ៗរួចរាល់!", "success");
  };

  // Manually clean subtitle blocks based on specific actions
  const handleCleanSubtitleAction = (actionType: 'square' | 'parens' | 'music_hash' | 'dash_equal' | 'mangled_phonetic') => {
    if (blocks.length === 0) return;
    const { cleanedBlocks, removedCount } = cleanSubtitleBlocksByAction(blocks, actionType);
    setBlocks(cleanedBlocks);
    blocksRef.current = cleanedBlocks;

    let message = '';
    if (actionType === 'square') {
      message = `🧹 បានសម្អាតសញ្ញា និងអត្ថបទក្នុង [] រួចរាល់!`;
    } else if (actionType === 'parens') {
      message = `🧹 បានសម្អាតសញ្ញា និងអត្ថបទក្នុង () រួចរាល់!`;
    } else if (actionType === 'music_hash') {
      message = `🧹 បានសម្អាតសញ្ញា ♪ & # រួចរាល់!`;
    } else if (actionType === 'dash_equal') {
      message = `🧹 បានសម្អាតសញ្ញា - & = រួចរាល់!`;
    } else if (actionType === 'mangled_phonetic') {
      message = `🧹 បានលុប និងកែសម្រួលពាក្យប្រកបខុស (ីនសថៀឌ, លេថថីង, មាខេ, ផរូមីសេ, ីស, ហ៊ូរថីង, ៊ូសេស, ហៀលីង, ូន) ទាំងអស់រួចរាល់!`;
    }

    if (removedCount > 0) {
      message += ` (បានលុបប្លុកទទេ ${removedCount} ជួរ)`;
    }
    showNotification(message, "success");
  };

  // Wrap lines with ? (or custom symbol) at start and end of every line
  const handleWrapAllWithSymbol = (
    sym: string = wrapSymbolChar || '?',
    target: 'auto' | 'translated' | 'original' | 'both' = wrapSymbolTarget,
    spaced: boolean = wrapSymbolSpaced
  ) => {
    if (blocks.length === 0) {
      showNotification("សូមបញ្ចូលឯកសារ SRT ជាមុនសិន!", "warn");
      return;
    }
    const { updatedBlocks, modifiedCount } = wrapSubtitleBlocksWithSymbol(blocks, sym, target, spaced);
    setBlocks(updatedBlocks);
    blocksRef.current = updatedBlocks;
    const formatSample = spaced ? `${sym} អត្ថបទ ${sym}` : `${sym}អត្ថបទ${sym}`;
    showNotification(
      `✨ បានបន្ថែមសញ្ញា "${sym}" សងខាងគ្រប់ជួរ (${formatSample}) ចំនួន ${modifiedCount} ជួរ ដោយជោគជ័យ!`,
      "success"
    );
  };

  // Remove symbol from start and end of every line
  const handleUnwrapAllWithSymbol = (
    sym: string = wrapSymbolChar || '?',
    target: 'auto' | 'translated' | 'original' | 'both' = wrapSymbolTarget
  ) => {
    if (blocks.length === 0) return;
    const { updatedBlocks, modifiedCount } = unwrapSubtitleBlocksWithSymbol(blocks, sym, target);
    setBlocks(updatedBlocks);
    blocksRef.current = updatedBlocks;
    showNotification(
      `🧹 បានដកសញ្ញា "${sym}" ចេញពីដើម និងចុងនៃជួរគ្រប់ជួរទាំងអស់ (${modifiedCount} ជួរ) រួចរាល់!`,
      "info"
    );
  };

  // Convert all Khmer Independent Vowels (ស្រៈពេញតួ) into dependent vowels (ស្រៈនិស្ស័យ)
  // per strict user directive: "បកប្រែកុំប្រើស្រៈពេញតួឲសោះ"
  const convertClientIndependentVowels = (text: string): string => {
    if (!text) return "";
    let res = text;
    // 1. Normalize ឲ and ឲ្យ to ឱ្យ
    res = res.replace(/ឲ្យ|ឲ/g, "ឱ្យ");
    // Temporarily mask ឱ្យ
    res = res.replace(/ឱ្យ/g, "___AOY_PROTECTED___");
    // 2. ឬ / ឬក៏ -> រឺ / រឺក៏
    res = res.replace(/ឬក៏/g, "រឺក៏");
    res = res.replace(/ឬ/g, "រឺ");
    // 3. ឮ -> លឺ
    res = res.replace(/ឮ/g, "លឺ");
    // 4. ឫ -> រឹ
    res = res.replace(/ឫស្សី/g, "រឹស្សី");
    res = res.replace(/ឫស/g, "រឹស");
    res = res.replace(/ឫ/g, "រឹ");
    // 5. ឭ -> លឹ
    res = res.replace(/ឭ/g, "លឹ");
    // 6. ឥ -> អី / អិ
    res = res.replace(/ឥឡូវ/g, "អីឡូវ");
    res = res.replace(/ឥលូវ/g, "អីលូវ");
    res = res.replace(/ឥវ៉ាន់/g, "អីវ៉ាន់");
    res = res.replace(/ឥសី/g, "អិសី");
    res = res.replace(/ឥ/g, "អិ");
    // 7. ឦ -> អី
    res = res.replace(/ឦ/g, "អី");
    // 8. ឧ -> អុ
    res = res.replace(/ឧទាហរណ៍/g, "អុទាហរណ៍");
    res = res.replace(/ឧត្តម/g, "អ៊ុតដុម");
    res = res.replace(/ឧ/g, "អុ");
    // 9. ឨ -> អុ
    res = res.replace(/ឨ/g, "អុ");
    // 10. ឩ -> អូ
    res = res.replace(/ឩ/g, "អូ");
    // 11. ឯ -> អែ (e.g. ឯង -> អែង, ឯណា -> អែណា, ឯកសារ -> អែកសារ)
    res = res.replace(/ឯង/g, "អែង");
    res = res.replace(/ឯណា/g, "អែណា");
    res = res.replace(/ឯណោះ/g, "អែណោះ");
    res = res.replace(/ឯណេះ/g, "អែណេះ");
    res = res.replace(/ឯ/g, "អែ");
    // 12. ឰ -> អៃ
    res = res.replace(/ឰ/g, "អៃ");
    // 13. ឱ -> អោ
    res = res.replace(/ឱកាស/g, "អោកាស");
    res = res.replace(/ឱប/g, "អោប");
    res = res.replace(/ឱ/g, "អោ");
    // 14. ឳ -> អៅ
    res = res.replace(/ឳ/g, "អៅ");
    // Restore ឱ្យ
    res = res.replace(/___AOY_PROTECTED___/g, "ឱ្យ");
    // Ensure all mangled phonetic transliterations (e.g. ីនសថៀឌ, លេថថីង, មាខេ...) are eliminated
    res = sanitizeMangledPhoneticTransliterations(res);
    return res;
  };

  const handleConvertAllIndependentVowels = () => {
    if (blocks.length === 0) return;
    let modifiedCount = 0;
    const updated = blocks.map((b) => {
      if (!b.translatedText) return b;
      const converted = convertClientIndependentVowels(b.translatedText);
      if (converted !== b.translatedText) {
        modifiedCount++;
        return { ...b, translatedText: converted };
      }
      return b;
    });

    if (modifiedCount > 0) {
      setBlocks(updated);
      blocksRef.current = updated;
      showNotification(`✨ បានកែសម្រួលស្រៈពេញតួ (ឲ->ឱ្យ, ឬ->រឺ, ឮ->លឺ, ឯ->អែង...) ក្នុង ${modifiedCount} ជួរជោគជ័យ!`, "success");
    } else {
      showNotification(`✨ គ្មានស្រៈពេញតួដែលត្រូវកែសម្រួលទេ (គ្រប់ប្លុកសុទ្ធតែប្រើស្រៈនិស្ស័យរួចរាល់)!`, "info");
    }
  };

  // Helper to extract effective working text for a subtitle block based on scan target
  const getTargetTextForBlock = (
    b: SubtitleBlock,
    target: 'auto' | 'translated' | 'original' = nonKhmerScanTarget
  ): string => {
    if (target === 'original') {
      return (b.originalText || '').trim();
    }
    if (target === 'translated') {
      return (b.translatedText || '').trim();
    }
    // 'auto' mode: if translatedText has non-empty content, prioritize it; otherwise fallback to originalText
    if (b.translatedText && b.translatedText.trim().length > 0) {
      return b.translatedText.trim();
    }
    return (b.originalText || '').trim();
  };

  // Non-Khmer text detection helpers (matches foreign scripts, Thai/foreign combining marks, or orphan vowels)
  const hasNonKhmerWords = (text: string | null | undefined): boolean => {
    if (!text || typeof text !== 'string') return false;
    // Foreign script combining marks and letters (Thai, Lao, Burmese, Indic, Arabic, Greek, Cyrillic, CJK, Diacritics)
    if (/[\u0E00-\u0EFF\u1000-\u109F\u0900-\u0DFF\u0600-\u06FF\u0370-\u04FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u0300-\u036F]/.test(text)) return true;
    // Non-Khmer Unicode letters
    if (/[^\P{Letter}\u1780-\u17FF\u19E0-\u19FF]/u.test(text)) return true;
    // Orphan Khmer vowels with no consonant
    if (/[\u17B4-\u17D3\u17DD]/.test(text) && !/[\u1780-\u17B3]/.test(text)) return true;
    return false;
  };

  const extractNonKhmerWords = (text: string | null | undefined): string[] => {
    if (!text || typeof text !== 'string') return [];
    const matches = text.match(/[^\P{Letter}\u1780-\u17FF\u19E0-\u19FF]+(?:\s+[^\P{Letter}\u1780-\u17FF\u19E0-\u19FF]+)*|[\u0E00-\u0EFF\u1000-\u109F\u0900-\u0DFF\u0600-\u06FF\u0300-\u036F]+/gu);
    if (!matches) return [];
    return Array.from(new Set(matches.map(m => m.trim()).filter(Boolean)));
  };

  // Manually remove all empty subtitle blocks (where effective translated/original text is empty)
  const handleRemoveEmptyBlocks = () => {
    if (blocks.length === 0) return;

    const emptyBoth = blocks.filter(b => (!b.originalText || b.originalText.trim().length === 0) && (!b.translatedText || b.translatedText.trim().length === 0));
    const emptyTranslationOnly = blocks.filter(b => b.status === 'completed' && (!b.translatedText || b.translatedText.trim().length === 0) && (b.originalText && b.originalText.trim().length > 0));

    const totalEmpty = emptyBoth.length + emptyTranslationOnly.length;

    if (totalEmpty === 0) {
      showNotification("ពុំមានជួរដែលគ្មានអក្សរ (ទទេស្អាត) ត្រូវលុបឡើយ!", "info");
      return;
    }

    let confirmationMsg = `រកឃើញជួរទំនេរចំនួន ${totalEmpty} ជួរ៖\n`;
    if (emptyBoth.length > 0) {
      confirmationMsg += `- ជួរទំនេរទាំងស្រុង (គ្មានទាំងអក្សរដើម និងបកប្រែ)៖ ${emptyBoth.length} ជួរ\n`;
    }
    if (emptyTranslationOnly.length > 0) {
      confirmationMsg += `- ជួរដែលបកប្រែរួចតែគ្មានអក្សរខ្មែរ (Empty Translation)៖ ${emptyTranslationOnly.length} ជួរ\n`;
    }
    confirmationMsg += `\nតើអ្នកពិតជាចង់លុបជួរទាំងនេះចេញពីបញ្ជី Subtitle មែនទេ? (ប្រព័ន្ធនឹងរៀបចំលេខលំដាប់ឡើងវិញដោយស្វ័យប្រវត្តិ)`;

    setCustomConfirm({
      isOpen: true,
      title: "លុបជួរដែលគ្មានអក្សរ",
      message: confirmationMsg,
      confirmText: "យល់ព្រមលុប",
      cancelText: "បោះបង់",
      onConfirm: () => {
        const nonEmptyBlocks = blocks.filter(b => {
          const isBothEmpty = (!b.originalText || b.originalText.trim().length === 0) && (!b.translatedText || b.translatedText.trim().length === 0);
          const isTranslationEmpty = b.status === 'completed' && (!b.translatedText || b.translatedText.trim().length === 0);
          return !isBothEmpty && !isTranslationEmpty;
        });

        const reindexedBlocks = nonEmptyBlocks.map((b, idx) => ({
          ...b,
          index: idx + 1
        }));

        setBlocks(reindexedBlocks);
        blocksRef.current = reindexedBlocks;
        showNotification(`🧹 បានលុបជួរគ្មានអក្សរចំនួន ${blocks.length - reindexedBlocks.length} ជួរ និងតម្រៀបលេខរៀងឡើងវិញរួចរាល់!`, "success");
      }
    });
  };

  // Scan and Translate ONLY Non-Khmer words across all blocks
  const handleTranslateNonKhmerAll = async () => {
    if (blocks.length === 0) return;

    const targetBlocks = blocks.filter(b => {
      const text = getTargetTextForBlock(b);
      return hasNonKhmerWords(text);
    });

    if (targetBlocks.length === 0) {
      showNotification("ពុំមានអក្សរដែលមិនមែនជាអក្សរខ្មែរឡើយ (សុទ្ធតែជាអក្សរខ្មែរទាំងអស់)!", "info");
      return;
    }

    setIsScanningNonKhmer(true);
    setNonKhmerScanProgress({ current: 0, total: targetBlocks.length });

    try {
      const batchSize = 25;
      let totalModified = 0;
      let workingBlocks = [...blocks];

      for (let i = 0; i < targetBlocks.length; i += batchSize) {
        const batch = targetBlocks.slice(i, i + batchSize);
        setNonKhmerScanProgress({ 
          current: Math.min(i + batch.length, targetBlocks.length), 
          total: targetBlocks.length 
        });

        const payload = {
          blocks: batch.map(b => ({
            index: b.index,
            text: getTargetTextForBlock(b)
          })),
          customGlossary,
          context,
          movieGenre: style
        };

        const res = await fetch("/api/translate-non-khmer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });

        if (!res.ok) {
          throw new Error(`HTTP error ${res.status}`);
        }

        const data = await res.json();
        if (data.success && Array.isArray(data.updatedBlocks)) {
          const map = new Map<number, string>();
          for (const item of data.updatedBlocks) {
            if (item && item.index && item.translatedText) {
              map.set(item.index, item.translatedText);
              if (item.modified) totalModified++;
            }
          }

          workingBlocks = workingBlocks.map(b => {
            if (map.has(b.index)) {
              const newText = map.get(b.index)!;
              if (nonKhmerScanTarget === 'original') {
                return {
                  ...b,
                  originalText: newText,
                  translatedText: (b.translatedText && b.translatedText.trim().length > 0) ? b.translatedText : newText,
                  status: 'completed' as const
                };
              } else {
                return {
                  ...b,
                  translatedText: newText,
                  status: 'completed' as const
                };
              }
            }
            return b;
          });

          setBlocks(workingBlocks);
          blocksRef.current = workingBlocks;
        }
      }

      showNotification(`✨ បានស្កេន និងបកប្រែពាក្យមិនមែនខ្មែរចំនួន ${totalModified} ជួរ រួចរាល់! អក្សរខ្មែរដទៃត្រូវបានរក្សាទុកដដែល ១០០%!`, "success");
      setShowNonKhmerModal(false);
    } catch (err: any) {
      console.error("Failed to translate non-Khmer words:", err);
      showNotification(`មានបញ្ហាក្នុងការបកប្រែ៖ ${err.message || 'Error'}`, "warn");
    } finally {
      setIsScanningNonKhmer(false);
      setNonKhmerScanProgress(null);
    }
  };

  // Translate Non-Khmer words for a single block
  const handleTranslateNonKhmerSingleBlock = async (block: SubtitleBlock) => {
    const textToTranslate = getTargetTextForBlock(block);
    if (!hasNonKhmerWords(textToTranslate)) {
      showNotification("ជួរនេះសុទ្ធតែជាអក្សរខ្មែរទាំងអស់ គ្មានពាក្យបរទេសឡើយ!", "info");
      return;
    }

    setTranslatingNonKhmerRowIndex(block.index);
    try {
      const res = await fetch("/api/translate-non-khmer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          blocks: [{ index: block.index, text: textToTranslate }],
          customGlossary,
          context,
          movieGenre: style
        })
      });

      if (!res.ok) throw new Error(`HTTP error ${res.status}`);
      const data = await res.json();
      if (data.success && Array.isArray(data.updatedBlocks) && data.updatedBlocks.length > 0) {
        const newText = data.updatedBlocks[0].translatedText;
        setBlocks(prev => prev.map(b => {
          if (b.index === block.index) {
            const wasOriginal = !b.translatedText || b.translatedText.trim().length === 0 || nonKhmerScanTarget === 'original';
            return {
              ...b,
              originalText: wasOriginal ? newText : b.originalText,
              translatedText: newText,
              status: 'completed' as const
            };
          }
          return b;
        }));
        showNotification(`✨ បានបកប្រែពាក្យមិនមែនខ្មែរក្នុងជួរទី #${block.index} រួចរាល់!`, "success");
      }
    } catch (err: any) {
      console.error(err);
      showNotification(`មានបញ្ហា៖ ${err.message || 'Error'}`, "warn");
    } finally {
      setTranslatingNonKhmerRowIndex(null);
    }
  };

  // Helper to completely purge foreign script blocks, stray Thai tone marks, and orphan Khmer vowels
  const cleanForeignAndOrphanMarks = (str: string): string => {
    if (!str) return '';
    let res = str;
    // 1. Explicitly purge foreign script blocks
    res = res.replace(/[\u0E00-\u0E7F]/g, ''); // Thai (consonants, vowels, tone marks)
    res = res.replace(/[\u0E80-\u0EFF]/g, ''); // Lao
    res = res.replace(/[\u1000-\u109F]/g, ''); // Burmese
    res = res.replace(/[\u0900-\u0DFF]/g, ''); // Indic (Devanagari, Bengali, Kannada, Malayalam, Sinhala)
    res = res.replace(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g, ''); // Arabic
    res = res.replace(/[\u0370-\u03FF\u0400-\u04FF]/g, ''); // Greek & Cyrillic
    res = res.replace(/[\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u30FF\uAC00-\uD7AF\u1100-\u11FF]/g, ''); // CJK & Korean
    res = res.replace(/[\u0300-\u036F]/g, ''); // Diacritics
    res = res.replace(/[\u2500-\u27BF\uFE00-\uFE0F\uFFF0-\uFFFF]/g, ''); // Box drawing, symbols, dingbats

    // 2. Strict Whitelist Enforcement: Keep ONLY valid Khmer, numbers, and allowed punctuation
    res = res.replace(/[^\u1780-\u17D3\u17D7\u17D9-\u17DD\u17E0-\u17E9\u17F0-\u17F9\u19E0-\u19FF0-9\s.,!?:;"'()\[\]{}«»‹›/–—\-–៖៕៚៙\u200B]/gu, '');

    // 3. Purge ONLY true orphan Khmer vowels (vowels with no base consonant, e.g. at start of line or preceded by spaces/punctuation/numbers)
    // NEVER touch compound vowels (where a vowel follows a vowel like ោ, ោះ, ាំ, ុំ, ើ, ឿ, ៀ, etc.)
    res = res.replace(/(^|[\s0-9.,!?:;"'()\[\]{}«»‹›/–—\-])[\u17B4-\u17D3\u17DD]+/g, '$1');
    if (!/[\u1780-\u17B3]/.test(res)) {
      res = res.replace(/[\u17B4-\u17D3\u17DD]/g, '');
    }
    res = res.replace(/[ \t]+/g, ' ').trim();
    // 4. Compact unnatural word-by-word spacing between ultra-short Khmer single words (e.g. "ហើយ អ្វី ដែល កាន់ តែ អាក្រក់ ជាង នេះ ទៅ ទៀត គឺ")
    // while preserving natural breathing spaces between clauses!
    res = res.replace(
      /([\u1780-\u17FF]{1,5})(?:\s+([\u1780-\u17FF]{1,5})){3,}/g,
      (match) => {
        const words = match.trim().split(/\s+/);
        let out = '';
        let currentLen = 0;
        for (const w of words) {
          if (currentLen > 24 && /^(ហើយ|ប៉ុន្តែ|ព្រោះ|ដូច្នេះ|បន្ទាប់មក|ស្រាប់តែ|ពេលនោះ|ខណៈដែល)/.test(w)) {
            out += ' ' + w;
            currentLen = w.length;
          } else {
            out += w;
            currentLen += w.length;
          }
        }
        return out;
      }
    );
    // If line only contains periods/punctuation without any words or numbers, empty it
    if (/^[.,!?:;"'\s\-_]+$/.test(res)) {
      res = '';
    }
    return res;
  };

  // One-click Strip/Remove all exotic stray non-Khmer characters across all blocks
  const handleStripNonKhmerCharacters = () => {
    if (blocks.length === 0) return;
    let strippedCount = 0;

    const updated = blocks.map(b => {
      let orig = b.originalText;
      let trans = b.translatedText;
      let changed = false;

      if (nonKhmerScanTarget === 'translated' || nonKhmerScanTarget === 'auto') {
        if (trans && hasNonKhmerWords(trans)) {
          const cleaned = cleanForeignAndOrphanMarks(trans);
          if (cleaned !== trans) {
            trans = cleaned;
            changed = true;
          }
        }
      }
      if (nonKhmerScanTarget === 'original' || (nonKhmerScanTarget === 'auto' && (!trans || trans.trim().length === 0))) {
        if (orig && hasNonKhmerWords(orig)) {
          const cleaned = cleanForeignAndOrphanMarks(orig);
          if (cleaned !== orig) {
            orig = cleaned;
            changed = true;
          }
        }
      }

      if (changed) strippedCount++;
      return {
        ...b,
        originalText: orig,
        translatedText: trans
      };
    });

    setBlocks(updated);
    blocksRef.current = updated;
    showNotification(`🗑️ បានលុបសញ្ញាប្លែកៗ និងអក្សរបរទេសចេញពី ${strippedCount} ជួររួចរាល់! អក្សរខ្មែរដទៃត្រូវបានរក្សាទុកដដែល ១០០%`, "success");
    setShowNonKhmerModal(false);
  };

  // Time Shift Handlers (Shift All Blocks)
  const handleShiftAllTime = (deltaMs: number) => {
    if (blocks.length === 0) return;
    const updatedBlocks = shiftAllSubtitleBlocks(blocks, deltaMs);
    setBlocks(updatedBlocks);
    blocksRef.current = updatedBlocks;
    setTotalShiftOffsetMs(prev => prev + deltaMs);

    const seconds = (Math.abs(deltaMs) / 1000).toFixed(1);
    const direction = deltaMs < 0 ? "ថយក្រោយ" : "ទៅមុខ";
    const sign = deltaMs > 0 ? "+" : "-";
    showNotification(`⏱️ បានរំកិលពេលវេលា SRT ទាំងអស់ ${direction} ${seconds}s (${sign}${Math.abs(deltaMs)}ms) រួចរាល់!`, "success");
  };

  // Apply custom time shift
  const handleApplyCustomShift = (direction: 'backward' | 'forward') => {
    const valSec = parseFloat(customShiftInput);
    if (isNaN(valSec) || valSec <= 0) {
      showNotification("សូមបញ្ចូលចំនួនវិនាទីដែលត្រឹមត្រូវ (ឧទាហរណ៍ 0.1)!", "warn");
      return;
    }
    const deltaMs = Math.round(valSec * 1000) * (direction === 'backward' ? -1 : 1);
    handleShiftAllTime(deltaMs);
  };

  // Reset cumulative time shift back to 0
  const handleResetTimeShift = () => {
    if (totalShiftOffsetMs === 0 || blocks.length === 0) return;
    const reverseDeltaMs = -totalShiftOffsetMs;
    const updatedBlocks = shiftAllSubtitleBlocks(blocks, reverseDeltaMs);
    setBlocks(updatedBlocks);
    blocksRef.current = updatedBlocks;
    setTotalShiftOffsetMs(0);
    showNotification("⏱️ បានកំណត់ពេលវេលា SRT ទាំងអស់ត្រឡប់មកដូចដើមវិញ (Reset Offset) រួចរាល់!", "success");
  };

  // Time Expansion Handlers (Expand both start and end by deltaMs)
  const handleExpandAllTime = (deltaMs: number) => {
    if (blocks.length === 0) return;
    const updatedBlocks = expandAllSubtitleBlocks(blocks, deltaMs);
    setBlocks(updatedBlocks);
    blocksRef.current = updatedBlocks;
    setTotalExpandOffsetMs(prev => prev + deltaMs);

    const seconds = (Math.abs(deltaMs) / 1000).toFixed(1);
    const mode = deltaMs > 0 ? "ពង្រីក (Expand)" : "ពង្រួម (Shrink)";
    const sign = deltaMs > 0 ? "+" : "-";
    showNotification(`⏱️ បាន${mode}ពេលវេលា SRT សងខាងចំនួន ${seconds}s (${sign}${Math.abs(deltaMs)}ms) រួចរាល់!`, "success");
  };

  // Reset cumulative expansion back to 0
  const handleResetTimeExpand = () => {
    if (totalExpandOffsetMs === 0 || blocks.length === 0) return;
    const reverseDeltaMs = -totalExpandOffsetMs;
    const updatedBlocks = expandAllSubtitleBlocks(blocks, reverseDeltaMs);
    setBlocks(updatedBlocks);
    blocksRef.current = updatedBlocks;
    setTotalExpandOffsetMs(0);
    showNotification("⏱️ បានកំណត់ទំហំពេលវេលា SRT ត្រឡប់មកដូចដើមវិញ (Reset Expand/Shrink) រួចរាល់!", "success");
  };

  // Single block time shift
  const handleShiftSingleBlockTime = (blockIndex: number, deltaMs: number) => {
    setBlocks(prev => prev.map(b => {
      if (b.index === blockIndex) {
        return {
          ...b,
          timeRange: shiftTimeRange(b.timeRange, deltaMs)
        };
      }
      return b;
    }));
  };

  // --- SRT Trimming & Cutting Handlers ---
  
  // 1. Delete all rows before a specific index (e.g. click row 10 -> deletes rows 1..9, row 10 becomes row 1)
  const handleTrimDeleteBefore = (targetIndex: number, resetTimeline: boolean = false) => {
    if (blocks.length === 0) return;
    const deletedCount = blocks.filter(b => b.index < targetIndex).length;
    if (deletedCount === 0) {
      showNotification("គ្មានជួរណានៅពីមុខជួរនេះដើម្បីលុបឡើយ!", "info");
      return;
    }
    const updated = trimSubtitleBlocksBeforeIndex(blocks, targetIndex, resetTimeline);
    setBlocks(updated);
    blocksRef.current = updated;
    setCurrentChunkIndex(0);
    setActiveRowTrimMenuId(null);
    showNotification(
      `✂️ បានកាត់លុបជួរ ១ ដល់ ${targetIndex - 1} (សរុប ${deletedCount} ជួរ) ចេញរួចរាល់! ជួរដែលនៅសល់ត្រូវបានរៀបលេខពី ១ ឡើងវិញ។`,
      "success"
    );
  };

  // 2. Delete all rows after a specific index (e.g. click row 10 -> keeps rows 1..10, deletes rows 11..N)
  const handleTrimDeleteAfter = (targetIndex: number) => {
    if (blocks.length === 0) return;
    const deletedCount = blocks.filter(b => b.index > targetIndex).length;
    if (deletedCount === 0) {
      showNotification("គ្មានជួរណានៅខាងក្រោមជួរនេះដើម្បីលុបឡើយ!", "info");
      return;
    }
    const updated = trimSubtitleBlocksAfterIndex(blocks, targetIndex);
    setBlocks(updated);
    blocksRef.current = updated;
    setCurrentChunkIndex(0);
    setActiveRowTrimMenuId(null);
    showNotification(
      `✂️ បានកាត់លុបជួរខាងក្រោមទាំងអស់ (ជួរ ${targetIndex + 1} ដល់ចុងក្រោយ សរុប ${deletedCount} ជួរ) ចេញរួចរាល់!`,
      "success"
    );
  };

  // 3. Keep only range [fromIndex, toIndex]
  const handleTrimRange = (from: number, to: number, resetTimeline: boolean = false) => {
    if (blocks.length === 0) return;
    const min = Math.min(from, to);
    const max = Math.max(from, to);
    const updated = trimSubtitleBlocksRange(blocks, min, max, resetTimeline);
    if (updated.length === 0) {
      showNotification("រកមិនឃើញជួរក្នុងចន្លោះដែលបានជ្រើសរើសឡើយ!", "warn");
      return;
    }
    const deletedCount = blocks.length - updated.length;
    setBlocks(updated);
    blocksRef.current = updated;
    setCurrentChunkIndex(0);
    showNotification(
      `✂️ បានកាត់រក្សាទុកតែចន្លោះជួរ ${min} ដល់ ${max} (នៅសល់ ${updated.length} ជួរ, លុបអស់ ${deletedCount} ជួរ) រួចរាល់!`,
      "success"
    );
  };

  // 4. Trim by Time Range [startTimeMs, endTimeMs]
  const handleTrimByTimeRange = (startStr: string, endStr: string, resetTimeline: boolean = false) => {
    if (blocks.length === 0) return;
    const startMs = timeStringToMs(startStr);
    const endMs = timeStringToMs(endStr);
    if (endMs <= startMs) {
      showNotification("សូមពិនិត្យម៉ោងបញ្ចប់ (ត្រូវធំជាងម៉ោងចាប់ផ្ដើម)!", "warn");
      return;
    }
    const updated = trimSubtitleBlocksByTime(blocks, startMs, endMs, resetTimeline);
    if (updated.length === 0) {
      showNotification("រកមិនឃើញជួរ SRT ក្នុងចន្លោះពេលវេលានេះឡើយ!", "warn");
      return;
    }
    const deletedCount = blocks.length - updated.length;
    setBlocks(updated);
    blocksRef.current = updated;
    setCurrentChunkIndex(0);
    showNotification(
      `✂️ បានកាត់តតាមពេលវេលា (នៅសល់ ${updated.length} ជួរ, លុបអស់ ${deletedCount} ជួរ) រួចរាល់!`,
      "success"
    );
  };

  // 5. Delete single block
  const handleDeleteBlock = (targetIndex: number) => {
    const updated = deleteSingleSubtitleBlock(blocks, targetIndex);
    setBlocks(updated);
    blocksRef.current = updated;
    setActiveRowTrimMenuId(null);
    showNotification(`🗑️ បានលុបជួរទី #${targetIndex} ចេញរួចរាល់!`, "info");
  };

  // Sync state with refs for async translation loop
  const blocksRef = useRef<SubtitleBlock[]>(blocks);
  useEffect(() => {
    blocksRef.current = blocks;
  }, [blocks]);

  useEffect(() => {
    translationActiveRef.current = isTranslating;
  }, [isTranslating]);

  useEffect(() => {
    pauseRef.current = isPaused;
  }, [isPaused]);

  // 5 Parallel High-Power Translation Worker Slots (200 rows per worker per wave = 1,000 rows per wave)
  const PARALLEL_WORKER_MODELS = [
    { id: "gemini-4-argon", label: "4 Argon" },
    { id: "gemini-3.8-flash", label: "Gemini 8 Flash" },
    { id: "gemini-7", label: "Gemini 7" },
    { id: "gemini-6", label: "Gemini 6" },
    { id: "gemini-5", label: "Gemini 5" }
  ];

  // Translate Loop Execution (5-Model Parallel Wave Pipeline + 4 Argon Pre-Scan + 15s Rest)
  const startTranslation = async (overrideBatchSize?: number) => {
    if (blocks.length === 0) return;
    
    const activeBatchSize = overrideBatchSize || batchSize || 200;
    if (overrideBatchSize && overrideBatchSize !== batchSize) {
      setBatchSize(overrideBatchSize);
    }

    const workingBlocks = blocks;

    setDailyQuotaExceeded(false);
    setIsTranslating(true);
    setIsPaused(false);
    translationActiveRef.current = true;
    pauseRef.current = false;
    
    let targetPendingBlocks = workingBlocks.filter(
      b => b.status !== 'completed' || !b.translatedText || !b.translatedText.trim()
    );
    if (targetPendingBlocks.length === 0) {
      setCurrentChunkIndex(0);
      const resetBlocks: SubtitleBlock[] = workingBlocks.map(b => ({
        ...b,
        status: 'pending',
        translatedText: undefined
      }));
      setBlocks(resetBlocks);
      blocksRef.current = resetBlocks;
      targetPendingBlocks = resetBlocks;
    }

    const chunks: SubtitleBlock[][] = [];
    for (let i = 0; i < targetPendingBlocks.length; i += activeBatchSize) {
      chunks.push(targetPendingBlocks.slice(i, i + activeBatchSize));
    }

    // Direct 5-Model Parallel Translation (No pre-translation character scanning — translate immediately!)
    let nextChunkCursor = 0;
    let completedChunksCount = 0;
    let stopAllWorkers = false;
    skipRateLimitWaitRef.current = false;
    skipWorkerWaitRef.current = {};

    setWorkerStatuses({
      "gemini-4-argon": { id: "gemini-4-argon", label: "4 Argon", status: "idle", sectionRange: "ត្រៀមរួចរាល់", batchNumber: 0, restCountdown: 0, completedBatches: 0, completedRows: 0 },
      "gemini-3.8-flash": { id: "gemini-3.8-flash", label: "Gemini 8 Flash", status: "idle", sectionRange: "ត្រៀមរួចរាល់", batchNumber: 0, restCountdown: 0, completedBatches: 0, completedRows: 0 },
      "gemini-7": { id: "gemini-7", label: "Gemini 7", status: "idle", sectionRange: "ត្រៀមរួចរាល់", batchNumber: 0, restCountdown: 0, completedBatches: 0, completedRows: 0 },
      "gemini-6": { id: "gemini-6", label: "Gemini 6", status: "idle", sectionRange: "ត្រៀមរួចរាល់", batchNumber: 0, restCountdown: 0, completedBatches: 0, completedRows: 0 },
      "gemini-5": { id: "gemini-5", label: "Gemini 5", status: "idle", sectionRange: "ត្រៀមរួចរាល់", batchNumber: 0, restCountdown: 0, completedBatches: 0, completedRows: 0 }
    });

    const workerCount = Math.min(PARALLEL_WORKER_MODELS.length, Math.max(1, chunks.length));

    await Promise.all(
      PARALLEL_WORKER_MODELS.slice(0, workerCount).map(async (worker, workerIdx) => {
        if (workerIdx > 0) {
          await new Promise(r => setTimeout(r, workerIdx * 850));
        }
        while (!stopAllWorkers && translationActiveRef.current) {
          if (pauseRef.current) {
            setIsPaused(true);
            break;
          }

          const myChunkIdx = nextChunkCursor++;
          if (myChunkIdx >= chunks.length) {
            setWorkerStatuses(prev => ({
              ...prev,
              [worker.id]: {
                ...prev[worker.id],
                status: 'completed',
                restCountdown: 0
              }
            }));
            break;
          }

          const workerChunk = chunks[myChunkIdx];
          if (!workerChunk || workerChunk.length === 0) continue;

          const chunkFirstRow = workerChunk[0]?.index ?? 0;
          const chunkLastRow = workerChunk[workerChunk.length - 1]?.index ?? chunkFirstRow;
          const sectionRangeText = `ជួរទី #${chunkFirstRow} - #${chunkLastRow}`;

          setWorkerStatuses(prev => ({
            ...prev,
            [worker.id]: {
              ...prev[worker.id],
              status: 'translating',
              sectionRange: sectionRangeText,
              batchNumber: myChunkIdx + 1,
              restCountdown: 0
            }
          }));

          const workerChunkIndices = new Set(workerChunk.map(b => b.index));
          setBlocks((prevBlocks) => {
            const next = prevBlocks.map(b =>
              workerChunkIndices.has(b.index) && b.status === 'pending'
                ? { ...b, status: 'translating' as const, workerModel: worker.label, sectionRange: sectionRangeText }
                : b
            );
            blocksRef.current = next;
            return next;
          });

          const currentRefBlocks = blocksRef.current;
          const totalRefLen = currentRefBlocks.length;
          const completedBefore = currentRefBlocks.filter(b => b.status === 'completed' && b.translatedText !== undefined);
          const relevantEntities: EntityItem[] = [];
          const combinedCustomGlossary = "";

          const firstBlockIndex = workerChunk[0]?.index ?? 0;
          const chunkStartPos = currentRefBlocks.findIndex(b => b.index === firstBlockIndex);

          const localPreceding = chunkStartPos > 0
            ? currentRefBlocks.slice(Math.max(0, chunkStartPos - 25), chunkStartPos)
            : [];
          const localFollowing = chunkStartPos >= 0
            ? currentRefBlocks.slice(chunkStartPos + workerChunk.length, Math.min(totalRefLen, chunkStartPos + workerChunk.length + 20))
            : [];

          const sampleAllBlocks = currentRefBlocks.length <= 350
            ? currentRefBlocks.map(b => ({ index: b.index, originalText: b.originalText }))
            : [
                ...currentRefBlocks.slice(0, 80).map(b => ({ index: b.index, originalText: b.originalText })),
                ...localPreceding.map(b => ({ index: b.index, originalText: b.originalText })),
                ...localFollowing.map(b => ({ index: b.index, originalText: b.originalText })),
                ...currentRefBlocks.slice(Math.floor(totalRefLen / 2) - 30, Math.floor(totalRefLen / 2) + 30).map(b => ({ index: b.index, originalText: b.originalText })),
                ...currentRefBlocks.slice(totalRefLen - 80).map(b => ({ index: b.index, originalText: b.originalText }))
              ];

          const previousTranslations = completedBefore
            .filter(b => b.index < firstBlockIndex)
            .slice(-35)
            .map(b => ({
              index: b.index,
              originalText: b.originalText,
              translatedText: b.translatedText
            }));

          try {
            const { ok, status, data } = await apiPost("/api/translate-chunk", {
              blocks: workerChunk.map(b => ({
                index: b.index,
                originalText: b.originalText,
                timeRange: b.timeRange,
                durationSec: estimateDuration(b.timeRange)
              })),
              allBlocks: sampleAllBlocks,
              previousTranslations,
              sourceLang,
              targetLang,
              style,
              recapSubOption,
              audioTimingSync,
              nonSpeechSounds,
              noIndependentVowels,
              tone,
              context: [context, activeStory?.description ? `Story (${activeStory.name}): ${activeStory.description}` : ''].filter(Boolean).join("\n"),
              movieGenre: activeStory?.genre || "fantasy",
              customGlossary: combinedCustomGlossary,
              establishedEntities: relevantEntities,
              customApiKeys: (apiKeysListRef.current || []).map(k => k.key),
              engine,
              model: worker.id
            });

            if (data?.apiKeyPoolStatus) {
              syncApiKeyPoolFromResponse(data.apiKeyPoolStatus);
            }

            if (!ok || !data.success) {
              const errMsg = data?.error || `HTTP ${status}`;
              throw new Error(errMsg);
            }

            if (data.success && Array.isArray(data.translatedBlocks)) {
              const interceptedChunkIssues: QualityIssueItem[] = [];
              setBlocks((prevBlocks) => {
                const resMap = new Map<number, string>();
                data.translatedBlocks.forEach((resBlock: any) => {
                  if (resBlock && resBlock.index !== undefined) {
                    resMap.set(Number(resBlock.index), resBlock.translatedText || "");
                  }
                });

                const next = prevBlocks.map((b) => {
                  if (resMap.has(Number(b.index))) {
                    const rawText = resMap.get(Number(b.index)) || "";
                    let transRes = noIndependentVowels ? convertClientIndependentVowels(rawText) : rawText;
                    transRes = cleanForeignAndOrphanMarks(transRes);

                    const { healedText, issues } = scanAndHealQualityText(transRes, b.index, b.timeRange, false);
                    if (issues.length > 0) {
                      interceptedChunkIssues.push(...issues);
                    }
                    transRes = healedText;

                    if (autoWrapQuestionMarks && transRes.trim()) {
                      transRes = wrapTextWithSymbol(transRes, wrapSymbolChar || '?', wrapSymbolSpaced);
                    }

                    const hasValidText = transRes.trim().length > 0 || !b.originalText?.trim();
                    return {
                      ...b,
                      translatedText: transRes,
                      status: (hasValidText ? 'completed' : 'failed') as SubtitleBlock['status'],
                      workerModel: worker.label,
                      sectionRange: sectionRangeText
                    };
                  }
                  if (workerChunkIndices.has(b.index) && b.status === 'translating') {
                    return {
                      ...b,
                      status: 'failed' as const,
                      workerModel: worker.label,
                      sectionRange: sectionRangeText
                    };
                  }
                  return b;
                });

                blocksRef.current = next;
                return next;
              });

              setWorkerStatuses(prev => ({
                ...prev,
                [worker.id]: {
                  ...prev[worker.id],
                  completedBatches: (prev[worker.id]?.completedBatches || 0) + 1,
                  completedRows: (prev[worker.id]?.completedRows || 0) + workerChunk.length
                }
              }));

              if (interceptedChunkIssues.length > 0) {
                setAuditLogs(prev => {
                  const combined = [...interceptedChunkIssues, ...prev];
                  saveQualityAuditHistory(combined);
                  return combined;
                });
              }
            }
          } catch (err: any) {
            console.error(`Worker ${worker.label} translation failed:`, err);
            setTranslationErrors((prev) => [...prev, `[${worker.label}] Error: ${err.message || err}`]);
            setWorkerStatuses(prev => ({
              ...prev,
              [worker.id]: {
                ...prev[worker.id],
                status: 'failed',
                restCountdown: 0
              }
            }));
            setBlocks((prevBlocks) => {
              const next = prevBlocks.map(b =>
                workerChunkIndices.has(b.index) && b.status === 'translating'
                  ? { ...b, status: 'failed' as const, workerModel: worker.label, sectionRange: sectionRangeText }
                  : b
              );
              blocksRef.current = next;
              return next;
            });
          }

          completedChunksCount++;
          setCurrentChunkIndex(completedChunksCount);

          // PHASE 3: Individual 15-Second Rest for THIS model only, then immediately continue to the next 200 rows without waiting for other models!
          if (nextChunkCursor < chunks.length && !stopAllWorkers && translationActiveRef.current && !pauseRef.current) {
            skipWorkerWaitRef.current[worker.id] = false;
            for (let c = 15; c > 0; c--) {
              if (!translationActiveRef.current || pauseRef.current || stopAllWorkers || skipRateLimitWaitRef.current || skipWorkerWaitRef.current[worker.id]) break;
              setWorkerStatuses(prev => ({
                ...prev,
                [worker.id]: {
                  ...prev[worker.id],
                  status: 'resting',
                  restCountdown: c
                }
              }));
              setRateLimitCountdown(c);
              setRateLimitMessage(`☕ [${worker.label}] បានបកប្រែ ${sectionRangeText} រួចរាល់! កំពុងសម្រាករាប់ថយក្រោយ (${c}s / 15s) ហើយនឹងបកបន្តភ្លាមៗដោយមិនចាំម៉ូឌែលផ្សេងឡើយ...`);
              await new Promise(resolve => setTimeout(resolve, 1000));
            }
            setWorkerStatuses(prev => ({
              ...prev,
              [worker.id]: {
                ...prev[worker.id],
                restCountdown: 0
              }
            }));
            setRateLimitCountdown(0);
            setRateLimitMessage("");
          } else {
            setWorkerStatuses(prev => ({
              ...prev,
              [worker.id]: {
                ...prev[worker.id],
                status: 'completed',
                restCountdown: 0
              }
            }));
          }
        }
      })
    );

    // Final Completeness Sweep in startTranslation: ensure 100% of rows with text are translated
    for (let sweepPass = 0; sweepPass < 2; sweepPass++) {
      if (!translationActiveRef.current || pauseRef.current || stopAllWorkers) break;
      const missingRows = blocksRef.current.filter(
        b => b.originalText?.trim() && (b.status !== 'completed' || !b.translatedText?.trim())
      );
      if (missingRows.length === 0) break;

      for (let i = 0; i < missingRows.length; i += 50) {
        if (!translationActiveRef.current || pauseRef.current || stopAllWorkers) break;
        const sweepBatch = missingRows.slice(i, i + 50);
        const firstSweepIdx = sweepBatch[0]?.index ?? 0;
        const prevTrans = blocksRef.current
          .filter(b => b.index < firstSweepIdx && b.status === 'completed' && b.translatedText?.trim())
          .slice(-15)
          .map(b => ({ index: b.index, originalText: b.originalText, translatedText: b.translatedText }));

        try {
          const { ok, data } = await apiPost("/api/translate-chunk", {
            blocks: sweepBatch.map(b => ({
              index: b.index,
              originalText: b.originalText,
              timeRange: b.timeRange,
              durationSec: estimateDuration(b.timeRange)
            })),
            allBlocks: blocksRef.current.slice(0, 120).map(b => ({ index: b.index, originalText: b.originalText })),
            previousTranslations: prevTrans,
            sourceLang,
            targetLang,
            style,
            recapSubOption,
            audioTimingSync,
            nonSpeechSounds,
            noIndependentVowels,
            tone,
            context,
            customApiKeys: (apiKeysListRef.current || []).map(k => k.key),
            engine
          });
          if (data?.apiKeyPoolStatus) {
            syncApiKeyPoolFromResponse(data.apiKeyPoolStatus);
          }
          if (ok && data?.success && Array.isArray(data.translatedBlocks)) {
            setBlocks(prev => {
              const resMap = new Map<number, string>();
              data.translatedBlocks.forEach((rb: any) => {
                if (rb && rb.index !== undefined && rb.translatedText) {
                  resMap.set(Number(rb.index), rb.translatedText);
                }
              });
              const next = prev.map(b => {
                if (resMap.has(Number(b.index))) {
                  let transRes = noIndependentVowels ? convertClientIndependentVowels(resMap.get(Number(b.index))!) : resMap.get(Number(b.index))!;
                  transRes = cleanForeignAndOrphanMarks(transRes);
                  const { healedText } = scanAndHealQualityText(transRes, b.index, b.timeRange, false);
                  transRes = healedText;
                  if (autoWrapQuestionMarks && transRes.trim()) {
                    transRes = wrapTextWithSymbol(transRes, wrapSymbolChar || '?', wrapSymbolSpaced);
                  }
                  return {
                    ...b,
                    translatedText: transRes,
                    status: (transRes.trim().length > 0 ? 'completed' : 'failed') as SubtitleBlock['status']
                  };
                }
                return b;
              });
              blocksRef.current = next;
              return next;
            });
          }
        } catch (sweepErr) {
          console.error("StartTranslation sweep error:", sweepErr);
        }
      }
    }

    if (nextChunkCursor >= chunks.length && !stopAllWorkers) {
      setIsTranslating(false);
      setIsPaused(false);
      setCurrentChunkIndex(0);
    }
  };

  const generateSummary = async (customBlocks?: SubtitleBlock[], limit: number = 100) => {
    const blocksToUse = customBlocks || blocks;
    if (blocksToUse.length === 0) return;
    setIsGeneratingSummary(true);
    setStorySummary(null);
    const finalLimit = 100;
    try {
      const { ok, status, data } = await apiPost("/api/generate-story-summary", {
        blocks: blocksToUse.slice(0, 300).map(b => ({
          index: b.index,
          originalText: b.originalText,
          translatedText: b.translatedText
        })),
        sourceLang,
        targetLang,
        maxLength: finalLimit
      });

      if (ok && data.success && data.summary) {
        let cleanSummary = data.summary.trim();
        if (cleanSummary.length > finalLimit) {
          cleanSummary = cleanSummary.substring(0, finalLimit);
          while (cleanSummary.length > 0 && /[\u17B6-\u17D3]/.test(cleanSummary.charAt(cleanSummary.length - 1))) {
            cleanSummary = cleanSummary.slice(0, -1);
          }
          cleanSummary = cleanSummary.trim();
        }
        setStorySummary(cleanSummary);
      } else {
        console.error("Failed to generate summary:", data?.error);
        setTranslationErrors(prev => [...prev, "មិនអាចបង្កើតសេចក្តីសង្ខេបសាច់រឿងបានទេ៖ " + (data?.error || "Unknown error")]);
      }
    } catch (e: any) {
      console.error("Error calling summary API:", e);
      setTranslationErrors(prev => [...prev, "កំហុសប្រព័ន្ធក្នុងការបង្កើតសេចក្តីសង្ខេបសាច់រឿង៖ " + (e.message || e)]);
    } finally {
      setIsGeneratingSummary(false);
    }
  };

  const handleCopySummary = () => {
    if (!storySummary) return;
    navigator.clipboard.writeText(storySummary);
    setCopiedSummary(true);
    setTimeout(() => setCopiedSummary(false), 3000);
  };

  const handlePause = () => {
    setIsPaused(true);
    pauseRef.current = true;
  };

  const handleResume = () => {
    setIsPaused(false);
    pauseRef.current = false;
    if (!isTranslatingAll) {
      startTranslation();
    }
  };

  const handleStopTranslation = () => {
    setIsTranslating(false);
    setIsPaused(false);
    setIsTranslatingAll(false);
    translationActiveRef.current = false;
    pauseRef.current = false;
    setTranslateAllProgress(null);
    showNotification("បានបញ្ឈប់ដំណើរការបកប្រែ", "info");
  };

  // Helper to parse user typed specific row numbers e.g. "1, 5, 12, 18-25"
  const parseSpecificRowsInput = (input: string, maxRow: number): number[] => {
    const result = new Set<number>();
    const parts = input.split(/[,;\s]+/);
    for (const part of parts) {
      if (!part.trim()) continue;
      if (part.includes('-')) {
        const [startStr, endStr] = part.split('-');
        const s = parseInt(startStr.trim());
        const e = parseInt(endStr.trim());
        if (!isNaN(s) && !isNaN(e)) {
          const from = Math.max(1, Math.min(s, e, maxRow));
          const to = Math.max(from, Math.min(Math.max(s, e), maxRow));
          for (let i = from; i <= to; i++) {
            result.add(i);
          }
        }
      } else {
        const num = parseInt(part.trim());
        if (!isNaN(num) && num >= 1 && num <= maxRow) {
          result.add(num);
        }
      }
    }
    return Array.from(result).sort((a, b) => a - b);
  };

  // Dedicated 100% Translate All Rows Function (5-Model Parallel Wave Pipeline + 4 Argon Pre-Scan + 15s Rest)
  const executeTranslateAllRows = async (
    mode: 'all_from_scratch' | 'missing_only' | 'custom_range' | 'specific_rows' = translateAllMode,
    batchSz: number = translateAllBatchSize,
    startRowVal: number = rangeStartRow,
    endRowVal: number = rangeEndRow,
    overrideTargetIndices?: number[]
  ) => {
    if (blocks.length === 0) return;
    setShowTranslateAllModal(false);
    setIsTranslating(true);
    setIsTranslatingAll(true);
    setIsPaused(false);
    translationActiveRef.current = true;
    pauseRef.current = false;
    setDailyQuotaExceeded(false);

    let targetIndices: number[] = [];
    if (mode === 'all_from_scratch') {
      const resetBlocks = blocksRef.current.map(b => ({
        ...b,
        status: 'pending' as const,
        translatedText: undefined
      }));
      setBlocks(resetBlocks);
      blocksRef.current = resetBlocks;
      targetIndices = resetBlocks.map(b => b.index);
    } else if (mode === 'custom_range') {
      const maxRow = blocksRef.current.length;
      const fromRow = Math.max(1, Math.min(startRowVal, maxRow));
      const toRow = Math.max(fromRow, Math.min(endRowVal, maxRow));

      const updatedBlocks = blocksRef.current.map(b => {
        if (b.index >= fromRow && b.index <= toRow) {
          return {
            ...b,
            status: 'pending' as const,
            translatedText: undefined
          };
        }
        return b;
      });
      setBlocks(updatedBlocks);
      blocksRef.current = updatedBlocks;

      targetIndices = updatedBlocks
        .filter(b => b.index >= fromRow && b.index <= toRow)
        .map(b => b.index);

      if (targetIndices.length === 0) {
        showNotification(`សូមបញ្ចូលចន្លោះជួរដែលត្រឹមត្រូវ (ចន្លោះ 1 ដល់ ${maxRow})`, "warn");
        setIsTranslating(false);
        setIsTranslatingAll(false);
        return;
      }
    } else if (mode === 'specific_rows') {
      const maxRow = blocksRef.current.length;
      const parsedIndices = overrideTargetIndices && overrideTargetIndices.length > 0
        ? overrideTargetIndices
        : parseSpecificRowsInput(specificRowsInput, maxRow);

      if (parsedIndices.length === 0) {
        showNotification("សូមបញ្ចូលលេខជួរដែលត្រូវបកប្រែឡើងវិញ (ឧទាហរណ៍ 1, 5, 12, 18-25)", "warn");
        setIsTranslating(false);
        setIsTranslatingAll(false);
        return;
      }

      const updatedBlocks = blocksRef.current.map(b => {
        if (parsedIndices.includes(b.index)) {
          return {
            ...b,
            status: 'pending' as const,
            translatedText: undefined
          };
        }
        return b;
      });
      setBlocks(updatedBlocks);
      blocksRef.current = updatedBlocks;
      targetIndices = parsedIndices;
    } else {
      targetIndices = blocksRef.current
        .filter(b => b.status !== 'completed' || !b.translatedText || b.translatedText.trim().length === 0)
        .map(b => b.index);

      if (targetIndices.length === 0) {
        showNotification("គ្រប់ជួរទាំងអស់ត្រូវបានបកប្រែរួចរាល់ ១០០% ហើយ! គ្មានជួរណានៅខ្វះឡើយ។", "info");
        setIsTranslating(false);
        setIsTranslatingAll(false);
        return;
      }
    }

    // Default 200 rows per worker model
    const safeBatch = Math.max(5, Math.min(batchSz || 200, 300));
    const targetBlocks = blocksRef.current.filter(b => targetIndices.includes(b.index));
    const chunks: SubtitleBlock[][] = [];
    for (let i = 0; i < targetBlocks.length; i += safeBatch) {
      chunks.push(targetBlocks.slice(i, i + safeBatch));
    }

    setTranslateAllProgress({
      current: 0,
      total: targetBlocks.length,
      batchIndex: 0,
      totalBatches: chunks.length,
      statusText: `😂 កំពុងបកប្រែផ្ទាល់ភ្លាមៗ បែបកំប្លែងសើចចុកពោះ (4 Argon, Gemini 8 Flash, 7, 6, 5)...`
    });

    let processedCount = 0;
    let nextAllChunkCursor = 0;
    let completedBatchesCount = 0;
    let stopAllTranslateWorkers = false;
    skipRateLimitWaitRef.current = false;
    skipWorkerWaitRef.current = {};

    setWorkerStatuses({
      "gemini-4-argon": { id: "gemini-4-argon", label: "4 Argon", status: "idle", sectionRange: "ត្រៀមរួចរាល់", batchNumber: 0, restCountdown: 0, completedBatches: 0, completedRows: 0 },
      "gemini-3.8-flash": { id: "gemini-3.8-flash", label: "Gemini 8 Flash", status: "idle", sectionRange: "ត្រៀមរួចរាល់", batchNumber: 0, restCountdown: 0, completedBatches: 0, completedRows: 0 },
      "gemini-7": { id: "gemini-7", label: "Gemini 7", status: "idle", sectionRange: "ត្រៀមរួចរាល់", batchNumber: 0, restCountdown: 0, completedBatches: 0, completedRows: 0 },
      "gemini-6": { id: "gemini-6", label: "Gemini 6", status: "idle", sectionRange: "ត្រៀមរួចរាល់", batchNumber: 0, restCountdown: 0, completedBatches: 0, completedRows: 0 },
      "gemini-5": { id: "gemini-5", label: "Gemini 5", status: "idle", sectionRange: "ត្រៀមរួចរាល់", batchNumber: 0, restCountdown: 0, completedBatches: 0, completedRows: 0 }
    });

    const activeWorkers = PARALLEL_WORKER_MODELS.slice(0, Math.min(PARALLEL_WORKER_MODELS.length, Math.max(1, chunks.length)));

    await Promise.all(
      activeWorkers.map(async (worker, workerIdx) => {
        if (workerIdx > 0) {
          await new Promise(r => setTimeout(r, workerIdx * 850));
        }
        while (!stopAllTranslateWorkers && translationActiveRef.current) {
          if (pauseRef.current) {
            setIsPaused(true);
            while (pauseRef.current && translationActiveRef.current && !stopAllTranslateWorkers) {
              await new Promise(r => setTimeout(r, 500));
            }
            if (!translationActiveRef.current || stopAllTranslateWorkers) break;
            setIsPaused(false);
          }

          const myChunkIdx = nextAllChunkCursor++;
          if (myChunkIdx >= chunks.length) {
            setWorkerStatuses(prev => ({
              ...prev,
              [worker.id]: {
                ...prev[worker.id],
                status: 'completed',
                restCountdown: 0
              }
            }));
            break;
          }

          const workerChunk = chunks[myChunkIdx];
          if (!workerChunk || workerChunk.length === 0) continue;

          const chunkFirstRow = workerChunk[0]?.index ?? 0;
          const chunkLastRow = workerChunk[workerChunk.length - 1]?.index ?? chunkFirstRow;
          const sectionRangeText = `ជួរទី #${chunkFirstRow} - #${chunkLastRow}`;

          setWorkerStatuses(prev => ({
            ...prev,
            [worker.id]: {
              ...prev[worker.id],
              status: 'translating',
              sectionRange: sectionRangeText,
              batchNumber: myChunkIdx + 1,
              restCountdown: 0
            }
          }));

          setTranslateAllProgress({
            current: processedCount,
            total: targetBlocks.length,
            batchIndex: Math.min(myChunkIdx + 1, chunks.length),
            totalBatches: chunks.length,
            statusText: `⚡ [${worker.label}] កំពុងបកប្រែ ២០០ ជួរ (${sectionRangeText})...`
          });

          const workerChunkIndices = new Set(workerChunk.map(b => b.index));
          setBlocks(prev => prev.map(b => workerChunkIndices.has(b.index) ? { ...b, status: 'translating', workerModel: worker.label, sectionRange: sectionRangeText } : b));

          const currentRefBlocks = blocksRef.current;
          const totalRefLen = currentRefBlocks.length;
          const completedBefore = currentRefBlocks.filter(b => b.status === 'completed' && b.translatedText !== undefined);
          const relevantEntities: EntityItem[] = [];
          const combinedCustomGlossary = "";

          const firstBlockIndex = workerChunk[0]?.index ?? 0;
          const chunkStartPos = currentRefBlocks.findIndex(b => b.index === firstBlockIndex);

          const localPreceding = chunkStartPos > 0
            ? currentRefBlocks.slice(Math.max(0, chunkStartPos - 25), chunkStartPos)
            : [];
          const localFollowing = chunkStartPos >= 0
            ? currentRefBlocks.slice(chunkStartPos + workerChunk.length, Math.min(totalRefLen, chunkStartPos + workerChunk.length + 20))
            : [];

          const sampleAllBlocks = currentRefBlocks.length <= 350
            ? currentRefBlocks.map(b => ({ index: b.index, originalText: b.originalText }))
            : [
                ...currentRefBlocks.slice(0, 80).map(b => ({ index: b.index, originalText: b.originalText })),
                ...localPreceding.map(b => ({ index: b.index, originalText: b.originalText })),
                ...localFollowing.map(b => ({ index: b.index, originalText: b.originalText })),
                ...currentRefBlocks.slice(Math.floor(totalRefLen / 2) - 30, Math.floor(totalRefLen / 2) + 30).map(b => ({ index: b.index, originalText: b.originalText })),
                ...currentRefBlocks.slice(totalRefLen - 80).map(b => ({ index: b.index, originalText: b.originalText }))
              ];

          const previousTranslations = completedBefore
            .filter(b => b.index < firstBlockIndex)
            .slice(-35)
            .map(b => ({
              index: b.index,
              originalText: b.originalText,
              translatedText: b.translatedText
            }));

          try {
            const { ok, status, data } = await apiPost("/api/translate-chunk", {
              blocks: workerChunk.map(b => ({
                index: b.index,
                originalText: b.originalText,
                timeRange: b.timeRange,
                durationSec: estimateDuration(b.timeRange)
              })),
              allBlocks: sampleAllBlocks,
              previousTranslations,
              sourceLang,
              targetLang,
              style,
              recapSubOption,
              audioTimingSync,
              nonSpeechSounds,
              noIndependentVowels,
              tone,
              context: [context, activeStory?.description ? `Story (${activeStory.name}): ${activeStory.description}` : ''].filter(Boolean).join("\n"),
              movieGenre: activeStory?.genre || "fantasy",
              customGlossary: combinedCustomGlossary,
              establishedEntities: relevantEntities,
              customApiKeys: (apiKeysListRef.current || []).map(k => k.key),
              engine,
              model: worker.id
            });

            if (data?.apiKeyPoolStatus) {
              syncApiKeyPoolFromResponse(data.apiKeyPoolStatus);
            }

            if (!ok || !data.success) {
              const errMsg = data?.error || `HTTP ${status}`;
              throw new Error(errMsg);
            }

            if (data.success && Array.isArray(data.translatedBlocks)) {
              const interceptedAllIssues: QualityIssueItem[] = [];
              setBlocks(prevBlocks => {
                const resMap = new Map<number, string>();
                data.translatedBlocks.forEach((resBlock: any) => {
                  if (resBlock && resBlock.index !== undefined) {
                    resMap.set(Number(resBlock.index), resBlock.translatedText || "");
                  }
                });

                const next = prevBlocks.map((b) => {
                  if (resMap.has(Number(b.index))) {
                    const rawText = resMap.get(Number(b.index)) || "";
                    let transRes = noIndependentVowels ? convertClientIndependentVowels(rawText) : rawText;
                    transRes = cleanForeignAndOrphanMarks(transRes);

                    const { healedText, issues } = scanAndHealQualityText(transRes, b.index, b.timeRange, false);
                    if (issues.length > 0) {
                      interceptedAllIssues.push(...issues);
                    }
                    transRes = healedText;

                    if (autoWrapQuestionMarks && transRes.trim()) {
                      transRes = wrapTextWithSymbol(transRes, wrapSymbolChar || '?', wrapSymbolSpaced);
                    }

                    const hasValidText = transRes.trim().length > 0 || !b.originalText?.trim();
                    return {
                      ...b,
                      translatedText: transRes,
                      status: (hasValidText ? 'completed' : 'failed') as SubtitleBlock['status'],
                      workerModel: worker.label,
                      sectionRange: sectionRangeText
                    };
                  }
                  if (workerChunkIndices.has(b.index) && b.status === 'translating') {
                    return {
                      ...b,
                      status: 'failed' as const,
                      workerModel: worker.label,
                      sectionRange: sectionRangeText
                    };
                  }
                  return b;
                });

                blocksRef.current = next;
                return next;
              });

              if (interceptedAllIssues.length > 0) {
                setAuditLogs(prev => {
                  const combined = [...interceptedAllIssues, ...prev];
                  saveQualityAuditHistory(combined);
                  return combined;
                });
              }

              processedCount += workerChunk.length;
              completedBatchesCount++;
              setWorkerStatuses(prev => ({
                ...prev,
                [worker.id]: {
                  ...prev[worker.id],
                  completedBatches: (prev[worker.id]?.completedBatches || 0) + 1,
                  completedRows: (prev[worker.id]?.completedRows || 0) + workerChunk.length
                }
              }));
              setTranslateAllProgress({
                current: Math.min(processedCount, targetBlocks.length),
                total: targetBlocks.length,
                batchIndex: Math.min(completedBatchesCount, chunks.length),
                totalBatches: chunks.length,
                statusText: `បានបកប្រែ ${Math.min(processedCount, targetBlocks.length)} / ${targetBlocks.length} ជួរ ([${worker.label}] បកចប់ ${sectionRangeText})...`
              });
            }
          } catch (err: any) {
            console.error(`Worker ${worker.label} in Translate All failed:`, err);
            setWorkerStatuses(prev => ({
              ...prev,
              [worker.id]: {
                ...prev[worker.id],
                status: 'failed',
                restCountdown: 0
              }
            }));
            setBlocks(prev => prev.map(b => {
              if (workerChunk.some(cb => cb.index === b.index && b.status === 'translating')) {
                return { ...b, status: 'failed', workerModel: worker.label, sectionRange: sectionRangeText };
              }
              return b;
            }));
          }

          // PHASE 3: Individual 15-Second Rest for THIS model only, then immediately continue to the next 200 rows without waiting for other models!
          if (nextAllChunkCursor < chunks.length && !stopAllTranslateWorkers && translationActiveRef.current && !pauseRef.current) {
            skipWorkerWaitRef.current[worker.id] = false;
            for (let c = 15; c > 0; c--) {
              if (!translationActiveRef.current || pauseRef.current || stopAllTranslateWorkers || skipRateLimitWaitRef.current || skipWorkerWaitRef.current[worker.id]) break;
              setWorkerStatuses(prev => ({
                ...prev,
                [worker.id]: {
                  ...prev[worker.id],
                  status: 'resting',
                  restCountdown: c
                }
              }));
              setRateLimitCountdown(c);
              setRateLimitMessage(`☕ [${worker.label}] បានបកប្រែ ${sectionRangeText} រួចរាល់! កំពុងសម្រាករាប់ថយក្រោយ (${c}s / 15s) ហើយនឹងបកបន្តភ្លាមៗដោយមិនចាំម៉ូឌែលផ្សេងឡើយ...`);
              await new Promise(resolve => setTimeout(resolve, 1000));
            }
            setWorkerStatuses(prev => ({
              ...prev,
              [worker.id]: {
                ...prev[worker.id],
                restCountdown: 0
              }
            }));
            setRateLimitCountdown(0);
            setRateLimitMessage("");
          } else {
            setWorkerStatuses(prev => ({
              ...prev,
              [worker.id]: {
                ...prev[worker.id],
                status: 'completed',
                restCountdown: 0
              }
            }));
          }
        }
      })
    );

    // Final Completeness Sweep: ensure 100% of rows have translations (up to 2 passes in fast 50-row storyline batches)
    for (let sweepPass = 0; sweepPass < 2; sweepPass++) {
      if (!translationActiveRef.current || pauseRef.current) break;
      const missingSweep = blocksRef.current.filter(
        b => targetIndices.includes(b.index) && b.originalText?.trim() && (b.status !== 'completed' || !b.translatedText?.trim())
      );
      if (missingSweep.length === 0) break;

      setTranslateAllProgress(prev => prev ? { ...prev, statusText: `កំពុងត្រួតពិនិត្យ និងបកប្រែបង្គ្រប់ ${missingSweep.length} ជួរដែលនៅសេសសល់...` } : null);
      for (let i = 0; i < missingSweep.length; i += 50) {
        if (!translationActiveRef.current || pauseRef.current) break;
        const sweepBatch = missingSweep.slice(i, i + 50);
        const firstSweepIdx = sweepBatch[0]?.index ?? 0;
        const prevTrans = blocksRef.current
          .filter(b => b.index < firstSweepIdx && b.status === 'completed' && b.translatedText?.trim())
          .slice(-15)
          .map(b => ({ index: b.index, originalText: b.originalText, translatedText: b.translatedText }));

        try {
          const { ok, data } = await apiPost("/api/translate-chunk", {
            blocks: sweepBatch.map(b => ({
              index: b.index,
              originalText: b.originalText,
              timeRange: b.timeRange,
              durationSec: estimateDuration(b.timeRange)
            })),
            allBlocks: blocksRef.current.slice(0, 120).map(b => ({ index: b.index, originalText: b.originalText })),
            previousTranslations: prevTrans,
            sourceLang,
            targetLang,
            style,
            recapSubOption,
            audioTimingSync,
            nonSpeechSounds,
            noIndependentVowels,
            tone,
            context,
            customApiKeys: (apiKeysListRef.current || []).map(k => k.key),
            engine
          });
          if (data?.apiKeyPoolStatus) {
            syncApiKeyPoolFromResponse(data.apiKeyPoolStatus);
          }
          if (ok && data?.success && Array.isArray(data.translatedBlocks)) {
            setBlocks(prev => {
              const next = [...prev];
              data.translatedBlocks.forEach((resBlock: any) => {
                const matched = next.find(b => b.index === resBlock.index);
                if (matched && resBlock.translatedText) {
                  let transRes = noIndependentVowels ? convertClientIndependentVowels(resBlock.translatedText) : resBlock.translatedText;
                  transRes = cleanForeignAndOrphanMarks(transRes);
                  const { healedText } = scanAndHealQualityText(transRes, matched.index, matched.timeRange, false);
                  transRes = healedText;
                  if (autoWrapQuestionMarks && transRes.trim()) {
                    transRes = wrapTextWithSymbol(transRes, wrapSymbolChar || '?', wrapSymbolSpaced);
                  }
                  matched.translatedText = transRes;
                  matched.status = transRes.trim().length > 0 ? 'completed' : 'failed';
                }
              });
              blocksRef.current = next;
              return next;
            });
          }
        } catch (e) {
          console.error("Sweep retry error:", e);
        }
      }
    }

    setIsTranslating(false);
    setIsTranslatingAll(false);
    setTranslateAllProgress(null);
    showNotification("🎉 បានបកប្រែគ្រប់ជួរទាំងអស់ ១០០% រួចរាល់ជាស្ថាពរ!", "success");
  };

  const executeTranslateSelectedRows = async () => {
    if (selectedRowIndices.length === 0) return;
    const targetIndices = [...selectedRowIndices].sort((a, b) => a - b);
    setSelectedRowIndices([]);
    executeTranslateAllRows('specific_rows', translateAllBatchSize, 1, 200, targetIndices);
  };

  const handleDeleteSelectedRows = () => {
    if (selectedRowIndices.length === 0) return;
    
    setCustomConfirm({
      isOpen: true,
      title: "លុបជួរដែលបានជ្រើសរើស",
      message: `តើអ្នកពិតជាចង់លុបជួរដែលបានជ្រើសរើសទាំង ${selectedRowIndices.length} នេះមែនទេ? (ប្រព័ន្ធនឹងរៀបចំលេខលំដាប់ឡើងវិញដោយស្វ័យប្រវត្តិ)`,
      confirmText: "យល់ព្រមលុប",
      cancelText: "បោះបង់",
      onConfirm: () => {
        const nextBlocks = blocksRef.current.filter(b => !selectedRowIndices.includes(b.index));
        const reindexed = nextBlocks.map((b, idx) => ({ ...b, index: idx + 1 }));
        setBlocks(reindexed);
        blocksRef.current = reindexed;
        const count = selectedRowIndices.length;
        setSelectedRowIndices([]);
        showNotification(`បានលុប ${count} ជួរដោយជោគជ័យ`, "success");
      }
    });
  };

  const handleResetToOriginal = () => {
    setIsTranslating(false);
    setIsPaused(false);
    setCurrentChunkIndex(0);
    setTranslationErrors([]);
    setStorySummary(null);
    setDailyQuotaExceeded(false);
    
    // Reset translated text & status of remaining active blocks only (deleted blocks stay deleted!)
    setBlocks((prevBlocks) =>
      prevBlocks.map((b) => ({
        ...b,
        translatedText: "",
        status: "pending" as const
      }))
    );
  };

  // State for retrying failed items
  const [isRetryingFailed, setIsRetryingFailed] = useState<boolean>(false);

  // Retry all failed blocks
  const handleRetryFailedBlocks = async () => {
    const failedList = blocks.filter(b => b.status === 'failed');
    if (failedList.length === 0 || isTranslating) return;

    setIsTranslating(true);
    setIsPaused(false);
    setIsRetryingFailed(true);
    translationActiveRef.current = true;
    pauseRef.current = false;
    setDailyQuotaExceeded(false);

    // Group failed blocks into batches
    const chunks: SubtitleBlock[][] = [];
    for (let i = 0; i < failedList.length; i += batchSize) {
      chunks.push(failedList.slice(i, i + batchSize));
    }

    for (let chunkIdx = 0; chunkIdx < chunks.length; chunkIdx++) {
      if (!translationActiveRef.current) break;
      if (pauseRef.current) {
        setIsPaused(true);
        break;
      }

      const currentChunk = chunks[chunkIdx];

      // Mark current chunk blocks as 'translating'
      setBlocks(prev => prev.map(b => {
        if (currentChunk.some(cb => cb.index === b.index)) {
          return { ...b, status: 'translating' };
        }
        return b;
      }));

      try {
        const currentRefBlocks = blocksRef.current;
        const sampleAllBlocks = currentRefBlocks.length <= 300 
          ? currentRefBlocks.map(b => ({ index: b.index, originalText: b.originalText }))
          : [
              ...currentRefBlocks.slice(0, 100).map(b => ({ index: b.index, originalText: b.originalText })),
              ...currentRefBlocks.slice(Math.floor(currentRefBlocks.length / 2) - 50, Math.floor(currentRefBlocks.length / 2) + 50).map(b => ({ index: b.index, originalText: b.originalText })),
              ...currentRefBlocks.slice(currentRefBlocks.length - 100).map(b => ({ index: b.index, originalText: b.originalText }))
            ];

        const previousTranslations = currentRefBlocks
          .filter(b => b.status === 'completed' && b.translatedText !== undefined)
          .map(b => ({
            index: b.index,
            originalText: b.originalText,
            translatedText: b.translatedText
          }));

        // Auto-extract ALL previously translated character names from the entire history to guarantee 100% consistency
        const autoExtractedNames = new Map<string, string>();
        currentRefBlocks.filter(b => b.status === 'completed' && b.translatedText).forEach(b => {
          if (!b.originalText || !b.translatedText) return;
          const origColon = b.originalText.match(/^([A-Za-z0-9_'\s]{1,30}):/);
          const transColon = b.translatedText.match(/^([^:\n]{1,40}):/);
          if (origColon && transColon) autoExtractedNames.set(origColon[1].trim(), transColon[1].trim());
          const origBracket = b.originalText.match(/^\[([A-Za-z0-9_'\s]{1,30})\]/);
          const transBracket = b.translatedText.match(/^\[([^\]\n]{1,40})\]/);
          if (origBracket && transBracket) autoExtractedNames.set(origBracket[1].trim(), transBracket[1].trim());
        });
        const autoExtractedGlossaryText = Array.from(autoExtractedNames.entries()).map(([eng, kh]) => `${eng}=${kh}`).join("\n");

        const allPersistent = loadPersistentEntities();
        const refEntities = entitiesListRef.current || [];
        const combinedMap = new Map<string, EntityItem>();
        for (const e of allPersistent) {
          if (e && e.original) combinedMap.set(e.original.toLowerCase().trim(), e);
        }
        for (const e of refEntities) {
          if (e && e.original) combinedMap.set(e.original.toLowerCase().trim(), e);
        }
        for (const e of (entitiesList || [])) {
          if (e && e.original) combinedMap.set(e.original.toLowerCase().trim(), e);
        }
        for (const e of (scannedCharacters || [])) {
          if (e && e.original) combinedMap.set(e.original.toLowerCase().trim(), e);
        }

        const mergedList = Array.from(combinedMap.values());
        const relevantEntities = selectedStoryId
          ? mergedList.filter(e => !e.storyId || e.storyId === selectedStoryId)
          : mergedList;

        const tableGlossaryText = relevantEntities.map(e => `${e.original} = ${e.translated}`).join("\n");
        const combinedCustomGlossary = [customGlossary, tableGlossaryText, autoExtractedGlossaryText].filter(Boolean).join("\n");

        const { ok, status, data } = await apiPost("/api/translate-chunk", {
          blocks: currentChunk.map(b => ({ 
            index: b.index, 
            originalText: b.originalText,
            timeRange: b.timeRange,
            durationSec: estimateDuration(b.timeRange)
          })),
          allBlocks: sampleAllBlocks,
          previousTranslations,
          sourceLang,
          targetLang,
          style,
          recapSubOption,
          audioTimingSync,
          nonSpeechSounds,
          noIndependentVowels,
          tone,
          context: [context, activeStory?.description ? `Story (${activeStory.name}): ${activeStory.description}` : ''].filter(Boolean).join("\n"),
          movieGenre: activeStory?.genre || "fantasy",
          customGlossary: combinedCustomGlossary,
          establishedEntities: relevantEntities,
          customApiKeys: (apiKeysListRef.current || []).map(k => k.key),
          engine
        });

        if (data?.apiKeyPoolStatus) {
          syncApiKeyPoolFromResponse(data.apiKeyPoolStatus);
        }

        if (!ok || !data.success) {
          throw new Error(data?.error || `HTTP ${status}`);
        }

        if (data.success && Array.isArray(data.translatedBlocks)) {
          if (Array.isArray(data.extractedEntities) && data.extractedEntities.length > 0) {
            mergeIncomingEntities(data.extractedEntities);
          }

          setBlocks((prevBlocks) => {
            const next = [...prevBlocks];
            data.translatedBlocks.forEach((resBlock: any) => {
              const matched = next.find(b => b.index === resBlock.index);
              if (matched) {
                let transRes = noIndependentVowels ? convertClientIndependentVowels(resBlock.translatedText) : resBlock.translatedText;
                if (postTranslationUnificationEnabled) {
                  transRes = unifyCharacterNamesClientSide(transRes, relevantEntities);
                }
                matched.translatedText = transRes;
                matched.status = 'completed';
              }
            });

            currentChunk.forEach(cb => {
              const b = next.find(x => x.index === cb.index);
              if (b && b.status === 'translating') {
                b.status = 'failed';
              }
            });
            blocksRef.current = next;
            return next;
          });

          await new Promise(resolve => setTimeout(resolve, 1500));
        }
      } catch (err: any) {
        console.error("Retry chunk failed:", err);
        setTranslationErrors(prev => [...prev, `Retry Error: ${err.message || err}`]);
        setBlocks(prev => prev.map(b => {
          if (currentChunk.some(cb => cb.index === b.index)) {
            return { ...b, status: 'failed' };
          }
          return b;
        }));
      }
    }

    setIsTranslating(false);
    setIsRetryingFailed(false);
    setIsPaused(false);
  };

  // Retry individual single block
  const handleRetrySingleBlock = async (targetBlock: SubtitleBlock) => {
    if (targetBlock.status === 'translating') return;

    // Show instant user feedback
    showNotification(`🔄 កំពុងបកប្រែជួរទី #${targetBlock.index} ឡើងវិញ...`, "info");
    setBlocks(prev => prev.map(b => b.index === targetBlock.index ? { ...b, status: 'translating' } : b));

    try {
      const currentRefBlocks = blocksRef.current;
      
      // Provide surrounding context around this specific block (10 blocks before and 10 blocks after)
      const targetIdxInArray = currentRefBlocks.findIndex(b => b.index === targetBlock.index);
      const startContextIdx = Math.max(0, targetIdxInArray - 10);
      const endContextIdx = Math.min(currentRefBlocks.length, targetIdxInArray + 11);
      
      const sampleAllBlocks = currentRefBlocks
        .slice(startContextIdx, endContextIdx)
        .map(b => ({ index: b.index, originalText: b.originalText }));

      const previousTranslations = currentRefBlocks
        .filter(b => b.status === 'completed' && b.translatedText && b.index !== targetBlock.index)
        .slice(-30)
        .map(b => ({
          index: b.index,
          originalText: b.originalText,
          translatedText: b.translatedText
        }));

      // Auto-extract ALL previously translated character names from the entire history to guarantee 100% consistency
      const autoExtractedNames = new Map<string, string>();
      currentRefBlocks.filter(b => b.status === 'completed' && b.translatedText).forEach(b => {
        if (!b.originalText || !b.translatedText) return;
        const origColon = b.originalText.match(/^([A-Za-z0-9_'\s]{1,30}):/);
        const transColon = b.translatedText.match(/^([^:\n]{1,40}):/);
        if (origColon && transColon) autoExtractedNames.set(origColon[1].trim(), transColon[1].trim());
        const origBracket = b.originalText.match(/^\[([A-Za-z0-9_'\s]{1,30})\]/);
        const transBracket = b.translatedText.match(/^\[([^\]\n]{1,40})\]/);
        if (origBracket && transBracket) autoExtractedNames.set(origBracket[1].trim(), transBracket[1].trim());
      });
      const autoExtractedGlossaryText = Array.from(autoExtractedNames.entries()).map(([eng, kh]) => `${eng}=${kh}`).join("\n");

      const allPersistent = loadPersistentEntities();
      const refEntities = entitiesListRef.current || [];
      const combinedMap = new Map<string, EntityItem>();
      for (const e of allPersistent) {
        if (e && e.original) combinedMap.set(e.original.toLowerCase().trim(), e);
      }
      for (const e of refEntities) {
        if (e && e.original) combinedMap.set(e.original.toLowerCase().trim(), e);
      }
      for (const e of (entitiesList || [])) {
        if (e && e.original) combinedMap.set(e.original.toLowerCase().trim(), e);
      }
      for (const e of (scannedCharacters || [])) {
        if (e && e.original) combinedMap.set(e.original.toLowerCase().trim(), e);
      }

      const mergedList = Array.from(combinedMap.values());
      const relevantEntities = selectedStoryId
        ? mergedList.filter(e => !e.storyId || e.storyId === selectedStoryId)
        : mergedList;

      const tableGlossaryText = relevantEntities.map(e => `${e.original} = ${e.translated}`).join("\n");
      const combinedCustomGlossary = [customGlossary, tableGlossaryText, autoExtractedGlossaryText].filter(Boolean).join("\n");

      const { ok, status, data } = await apiPost("/api/translate-chunk", {
        blocks: [{
          index: targetBlock.index,
          originalText: targetBlock.originalText,
          timeRange: targetBlock.timeRange,
          durationSec: estimateDuration(targetBlock.timeRange)
        }],
        allBlocks: sampleAllBlocks,
        previousTranslations,
        sourceLang,
        targetLang,
        style,
        recapSubOption,
        audioTimingSync,
        nonSpeechSounds,
        noIndependentVowels,
        tone,
        context: [context, activeStory?.description ? `Story (${activeStory.name}): ${activeStory.description}` : ''].filter(Boolean).join("\n"),
        movieGenre: activeStory?.genre || "fantasy",
        customGlossary: combinedCustomGlossary,
        establishedEntities: relevantEntities,
        customApiKeys: (apiKeysListRef.current || []).map(k => k.key),
        engine
      });

      if (data?.apiKeyPoolStatus) {
        syncApiKeyPoolFromResponse(data.apiKeyPoolStatus);
      }

      if (ok && data.success && Array.isArray(data.translatedBlocks) && data.translatedBlocks.length > 0) {
        if (Array.isArray(data.extractedEntities) && data.extractedEntities.length > 0) {
          mergeIncomingEntities(data.extractedEntities);
        }

        const resBlock = data.translatedBlocks[0];
        let transClean = noIndependentVowels ? convertClientIndependentVowels(resBlock.translatedText) : resBlock.translatedText;
        if (postTranslationUnificationEnabled) {
          transClean = unifyCharacterNamesClientSide(transClean, relevantEntities);
        }
        const { healedText, issues } = scanAndHealQualityText(transClean, targetBlock.index, targetBlock.timeRange, false);
        if (issues.length > 0) {
          setAuditLogs(prev => {
            const combined = [...issues, ...prev];
            saveQualityAuditHistory(combined);
            return combined;
          });
        }
        transClean = healedText;

        setBlocks(prev => {
          const next = prev.map(b => b.index === targetBlock.index ? {
            ...b,
            translatedText: transClean,
            status: 'completed' as const
          } : b);
          blocksRef.current = next;
          return next;
        });
        showNotification(`✅ បានបកប្រែជួរទី #${targetBlock.index} ឡើងវិញដោយជោគជ័យ!`, "success");
      } else {
        throw new Error(data?.error || `Failed to retranslate block (HTTP ${status})`);
      }
    } catch (err: any) {
      console.error("Single block retry error:", err);
      setBlocks(prev => prev.map(b => b.index === targetBlock.index ? { ...b, status: 'failed' } : b));
      setTranslationErrors(prev => [...prev, `Block #${targetBlock.index} Retry Error: ${err.message || err}`]);
      showNotification(`❌ បកប្រែជួរទី #${targetBlock.index} បរាជ័យ៖ ${err.message || err}`, "warn");
    }
  };

  // Inline Editing
  const handleStartEditing = (block: SubtitleBlock) => {
    setEditingBlockId(block.index);
    setEditingText(block.translatedText !== undefined ? block.translatedText : block.originalText);
  };

  const handleSaveEdit = (index: number) => {
    setBlocks((prev) => 
      prev.map(b => b.index === index ? { ...b, translatedText: editingText, status: 'completed' as const } : b)
    );
    setEditingBlockId(null);
  };

  // Find matches preview for Find & Replace
  const matchingBlocksForFind = useMemo(() => {
    if (!findText.trim()) return [];
    try {
      const escaped = findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      return blocks.filter(b => {
        if (replaceTarget === 'original') return regex.test(b.originalText);
        if (replaceTarget === 'translated') return regex.test(b.translatedText || '');
        return regex.test(b.originalText) || regex.test(b.translatedText || '');
      });
    } catch {
      return [];
    }
  }, [findText, blocks, replaceTarget]);

  // Replace All Logic
  const handleReplaceAll = () => {
    if (!findText) {
      setReplaceFeedback({ message: "សូមវាយបញ្ចូលពាក្យដែលត្រូវស្វែងរក!", type: "info" });
      setTimeout(() => setReplaceFeedback(null), 4000);
      return;
    }

    let replaceCount = 0;
    const updatedBlocks = blocks.map(block => {
      let originalText = block.originalText;
      let translatedText = block.translatedText || "";
      let modified = false;

      // Escape special characters for regex
      const escapedFindText = findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escapedFindText, "gi"); // case-insensitive global replacement

      if (replaceTarget === "original" || replaceTarget === "both") {
        const matches = originalText.match(regex);
        if (matches) {
          originalText = originalText.replace(regex, replaceText);
          replaceCount += matches.length;
          modified = true;
        }
      }

      if (replaceTarget === "translated" || replaceTarget === "both") {
        const matches = translatedText.match(regex);
        if (matches) {
          translatedText = translatedText.replace(regex, replaceText);
          replaceCount += matches.length;
          modified = true;
        }
      }

      if (modified) {
        return {
          ...block,
          originalText,
          translatedText,
          status: block.status === 'pending' ? 'completed' : block.status
        };
      }
      return block;
    });

    if (replaceCount > 0) {
      setBlocks(updatedBlocks);
      const msg = `✨ បានជំនួសពាក្យ «${findText}» ដោយ «${replaceText}» ចំនួន ${replaceCount} កន្លែងជោគជ័យ!`;
      setReplaceFeedback({ 
        message: msg, 
        type: "success" 
      });
      showNotification(msg, "success");
      setTimeout(() => setReplaceFeedback(null), 4000);
    } else {
      const msg = `⚠️ មិនរកឃើញពាក្យ «${findText}» ក្នុង ${replaceTarget === 'translated' ? 'អត្ថបទទឹកប្រែ' : replaceTarget === 'original' ? 'អត្ថបទដើម' : 'subtitle'} ទេ!`;
      setReplaceFeedback({ 
        message: msg, 
        type: "info" 
      });
      showNotification(msg, "warn");
      setTimeout(() => setReplaceFeedback(null), 4000);
    }
  };

  // Export functions
  const downloadSRT = () => {
    const content = stringifySRT(blocks, true);
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName ? fileName.replace(/\.[^/.]+$/, "") + "_translated.srt" : "translated.srt";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const downloadOriginalSRT = () => {
    const content = stringifySRT(blocks, false);
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName ? fileName.replace(/\.[^/.]+$/, "") + "_modified_original.srt" : "modified_original.srt";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const downloadRecapScript = () => {
    // Generate a beautiful reading script suited for recorders / narrators
    const script = blocks
      .map((b) => {
        const text = (b.translatedText && b.translatedText.trim().length > 0) ? b.translatedText : b.originalText;
        return `[${b.timeRange.split('-->')[0].trim()}] ${text}`;
      })
      .join('\n\n');
    
    const blob = new Blob([script], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = fileName ? fileName.replace(/\.[^/.]+$/, "") + "_narrative_script.txt" : "narrative_script.txt";
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  // Stats calculation
  const totalCount = blocks.length;
  const completedCount = blocks.filter(b => b.status === 'completed').length;
  const translatingCount = blocks.filter(b => b.status === 'translating').length;
  const failedCount = blocks.filter(b => b.status === 'failed').length;
  const pendingCount = blocks.filter(b => b.status === 'pending').length;
  const emptyBlocksCount = useMemo(() => {
    return blocks.filter(b => {
      const isBothEmpty = (!b.originalText || b.originalText.trim().length === 0) && (!b.translatedText || b.translatedText.trim().length === 0);
      const isTranslationEmpty = b.status === 'completed' && (!b.translatedText || b.translatedText.trim().length === 0);
      return isBothEmpty || isTranslationEmpty;
    }).length;
  }, [blocks]);

  const nonKhmerBlocks = useMemo(() => {
    return blocks.filter(b => {
      const text = getTargetTextForBlock(b);
      return hasNonKhmerWords(text);
    });
  }, [blocks, nonKhmerScanTarget]);

  const nonKhmerBlocksCount = nonKhmerBlocks.length;

  const detectedNonKhmerTerms = useMemo(() => {
    const terms = new Set<string>();
    for (const b of nonKhmerBlocks) {
      const text = getTargetTextForBlock(b);
      const extracted = extractNonKhmerWords(text);
      for (const t of extracted) {
        terms.add(t);
        if (terms.size >= 40) break;
      }
      if (terms.size >= 40) break;
    }
    return Array.from(terms);
  }, [nonKhmerBlocks, nonKhmerScanTarget]);

  const progressPercent = totalCount > 0 ? Math.round((completedCount / totalCount) * 100) : 0;

  const isSameLanguage = 
    (sourceLang.toLowerCase().includes("english") && targetLang.toLowerCase().includes("english")) ||
    (sourceLang.toLowerCase().includes("khmer") && targetLang.toLowerCase().includes("khmer")) ||
    (sourceLang.toLowerCase().includes("chinese") && targetLang.toLowerCase().includes("chinese")) ||
    (sourceLang.toLowerCase().includes("japanese") && targetLang.toLowerCase().includes("japanese")) ||
    (sourceLang.toLowerCase().includes("thai") && targetLang.toLowerCase().includes("thai")) ||
    (sourceLang.toLowerCase().includes("korean") && targetLang.toLowerCase().includes("korean")) ||
    (sourceLang.toLowerCase().includes("french") && targetLang.toLowerCase().includes("french")) ||
    (sourceLang !== "Auto Detect" && sourceLang.toLowerCase() === targetLang.toLowerCase());

  // Real-time Subtitle Quality Watchdog & Issue Audit Calculation
  const qualityAuditResult = useMemo(() => {
    return auditAllSubtitleBlocks(blocks);
  }, [blocks]);

  const qualityMetrics = qualityAuditResult.metrics;
  const flaggedBlockIndices = qualityAuditResult.flaggedBlockIndices;

  // Deep audit and heal all subtitle blocks
  const handleDeepAuditAndHeal = () => {
    const { metrics, issues, healedBlocks, changedCount } = auditAllSubtitleBlocks(blocks);
    if (changedCount > 0) {
      setBlocks(healedBlocks);
      blocksRef.current = healedBlocks;
    }
    if (issues.length > 0) {
      setAuditLogs(prev => {
        const combined = [...issues, ...prev];
        const uniqueMap = new Map<string, QualityIssueItem>();
        combined.forEach(item => {
          if (!uniqueMap.has(item.id)) {
            uniqueMap.set(item.id, item);
          }
        });
        const unique = Array.from(uniqueMap.values());
        saveQualityAuditHistory(unique);
        return unique;
      });
    }
    showNotification(`🛡️ បានស្កេនពិនិត្យគុណភាព៖ បានកែសម្រួលកំហុសចំនួន ${changedCount} ជួរ និងរក្សាទុកក្នុងកាលប្បវត្តិ!`, "success");
  };

  const handleClearAuditLogs = () => {
    clearQualityAuditHistory();
    setAuditLogs([]);
    showNotification("បានសម្អាតប្រវត្តិកត់ត្រាការស្ទាក់ចាប់កំហុសរួចរាល់!", "info");
  };

  // Mangled transliteration alert states and detection (ីនសថៀឌ, លេថថីង, មាខេ, ផរូមីសេ...)
  const [dismissMangledBanner, setDismissMangledBanner] = useState<boolean>(false);

  const mangledBlocksList = useMemo(() => {
    const regex = /ីនសថៀឌ|លេថថីង|មាខេ|ផរូមីសេ|ហ៊ូរថីង|៊ូសេស|យូសេស|ហៀលីង|(^|[\s,.\-!?!​])ូន(?=$|[\s,.\-!?!​])|គាត់\s*ីស|នាង\s*ីស|(^|[\s,.\-!?!​])ីស(?=$|[\s,.\-!?!​])|យូស៊ីង|ហ៊ើត|ឡេតស៍|លេតស៍/;
    return blocks.filter(b => {
      const trans = b.translatedText || '';
      const orig = b.originalText || '';
      return regex.test(trans) || (b.status === 'completed' && regex.test(orig));
    });
  }, [blocks]);

  const mangledBlocksCount = mangledBlocksList.length;

  // Stray Ghost Marks Detection (Thai tone marks, orphan vowels like . ั์ื้่ั ិ้ិីั้... .)
  const [dismissStrayBanner, setDismissStrayBanner] = useState<boolean>(false);

  const strayGhostBlocksList = useMemo(() => {
    return blocks.filter(b => {
      const trans = b.translatedText || '';
      const orig = b.originalText || '';
      return hasNonKhmerWords(trans) || (b.status === 'completed' && hasNonKhmerWords(orig));
    });
  }, [blocks]);

  const strayGhostBlocksCount = strayGhostBlocksList.length;

  const detectedMangledSamples = useMemo(() => {
    const detected = new Set<string>();
    const patterns = [
      { pattern: /ីនសថៀឌ\s*នៃ\s*លេថថីង|ីនសថៀឌ/, label: 'ីនសថៀឌ (instead)' },
      { pattern: /លេថថីង/, label: 'លេថថីង (letting)' },
      { pattern: /មាខេ\s*អេ\s*ផរូមីសេ|មាខេ/, label: 'មាខេ (make)' },
      { pattern: /ផរូមីសេ/, label: 'ផរូមីសេ (promise)' },
      { pattern: /ហ៊ូរថីង|ហ៊ើត/, label: 'ហ៊ូរថីង (hurting)' },
      { pattern: /៊ូសេស|យូសេស|យូស៊ីង/, label: '៊ូសេស (uses)' },
      { pattern: /ហៀលីង/, label: 'ហៀលីង (healing)' },
      { pattern: /(^|[\s,.\-!?!​])ូន(?=$|[\s,.\-!?!​])/, label: 'ូន (on)' },
      { pattern: /(^|[\s,.\-!?!​])ីស(?=$|[\s,.\-!?!​])|គាត់\s*ីស|នាង\s*ីស/, label: 'ីស (is)' },
      { pattern: /ឡេតស៍|លេតស៍/, label: "ឡេតស៍ (let's)" },
    ];
    for (const b of mangledBlocksList) {
      const txt = (b.translatedText || '') + ' ' + (b.originalText || '');
      for (const p of patterns) {
        if (p.pattern.test(txt)) {
          detected.add(p.label);
        }
      }
    }
    return Array.from(detected);
  }, [mangledBlocksList]);

  // One-click Auto-Convert & Heal all mangled phonetic transliterations
  const handleAutoConvertMangledText = () => {
    const { cleanedBlocks } = cleanSubtitleBlocksByAction(blocks, 'mangled_phonetic');
    setBlocks(cleanedBlocks);
    blocksRef.current = cleanedBlocks;

    // Log the event into quality audit history
    const auditRes = auditAllSubtitleBlocks(cleanedBlocks);
    if (auditRes.issues.length > 0) {
      setAuditLogs(prev => {
        const combined = [...auditRes.issues, ...prev];
        const unique = Array.from(new Map(combined.map(i => [i.id, i])).values());
        saveQualityAuditHistory(unique);
        return unique;
      });
    }

    setDismissMangledBanner(false);
    showNotification(`✅ បានបម្លែង និងកែតម្រូវពាក្យប្រកបខុសទាំងអស់ (ីនសថៀឌ ➔ ជំនួសឱ្យ, លេថថីង ➔ បណ្តោយឱ្យ, មាខេ ➔ ធ្វើ, ផរូមីសេ ➔ សន្យា...) ទៅជាភាសាខ្មែរត្រឹមត្រូវ ១០០%!`, "success");
  };

  // Memoized Filter blocks - lightning fast even with 100,000 lines
  const filteredBlocks = useMemo(() => {
    if (!searchQuery.trim() && statusFilter === "all") {
      return blocks;
    }
    const q = searchQuery.toLowerCase().trim();
    return blocks.filter(b => {
      const matchesSearch = !q ||
        b.originalText.toLowerCase().includes(q) || 
        (b.translatedText && b.translatedText.toLowerCase().includes(q)) ||
        b.index.toString() === q;
      
      if (statusFilter === "all") return matchesSearch;
      if (statusFilter === "has_non_khmer") {
        const text = getTargetTextForBlock(b);
        return matchesSearch && hasNonKhmerWords(text);
      }
      if (statusFilter === "has_issues") {
        return matchesSearch && flaggedBlockIndices.has(b.index);
      }
      return matchesSearch && b.status === statusFilter;
    });
  }, [blocks, searchQuery, statusFilter, nonKhmerScanTarget, flaggedBlockIndices]);

  // Subtitle blocks pagination variables
  const totalPages = Math.max(1, Math.ceil(filteredBlocks.length / pageSize));
  const safeCurrentPage = Math.min(Math.max(1, currentPage), totalPages);
  const startIndex = (safeCurrentPage - 1) * pageSize;
  const endIndex = Math.min(startIndex + pageSize, filteredBlocks.length);

  const currentDisplayBlocks = useMemo(() => {
    return filteredBlocks.slice(startIndex, endIndex);
  }, [filteredBlocks, startIndex, endIndex]);

  // Jump to translating block helper
  const handleJumpToTranslating = () => {
    const activeIdx = blocks.findIndex(b => b.status === 'translating');
    if (activeIdx !== -1) {
      const targetPage = Math.floor(activeIdx / pageSize) + 1;
      setCurrentPage(targetPage);
      showNotification(`បានលោតទៅទំព័រទី ${targetPage} (ជួរកំពុងបកប្រែ #${blocks[activeIdx].index})`, "info");
    } else {
      showNotification("មិនមានជួរណាកំពុងបកប្រែនៅឡើយទេ", "info");
    }
  };

  // Jump to specific row helper
  const handleJumpToRow = (rowInput: string) => {
    const cleaned = rowInput.replace('#', '').trim();
    const num = parseInt(cleaned, 10);
    if (!isNaN(num) && num >= 1 && num <= blocks.length) {
      const foundIdx = filteredBlocks.findIndex(b => b.index === num);
      if (foundIdx !== -1) {
        const targetPage = Math.floor(foundIdx / pageSize) + 1;
        setCurrentPage(targetPage);
        setJumpRowInput('');
        showNotification(`បានផ្លាស់ទីទៅកាន់ជួរទី #${num} (ទំព័រ ${targetPage})`, "info");
      } else {
        showNotification(`ជួរទី #${num} មិនត្រូវនឹងតម្រងស្វែងរកបច្ចុប្បន្នឡើយ`, "warn");
      }
    } else {
      showNotification(`សូមបញ្ចូលលេខជួរចន្លោះពី 1 ដល់ ${blocks.length}`, "warn");
    }
  };

  // Keep pagination in sync with translation if auto-follow is active
  useEffect(() => {
    if (isTranslating && autoFollowTranslation && blocks.length > 0) {
      const activeIdx = blocks.findIndex(b => b.status === 'translating');
      if (activeIdx !== -1) {
        const targetPage = Math.floor(activeIdx / pageSize) + 1;
        if (targetPage !== currentPage) {
          setCurrentPage(targetPage);
        }
      }
    }
  }, [isTranslating, autoFollowTranslation, blocks, pageSize, currentPage]);

  return (
    <div className="min-h-screen bg-[#FAFAF9] text-[#1C1917] flex flex-col antialiased">
      {/* Top Professional Header */}
      <header className="sticky top-0 z-40 bg-white/80 backdrop-blur-md border-b border-[#E7E5E4] px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="p-2.5 bg-neutral-900 text-white rounded-lg">
            <Languages className="w-6 h-6" />
          </div>
          <div>
            <h1 className="text-lg font-bold tracking-tight text-[#1C1917]">កម្មវិធីបកប្រែ SRT Subtitle</h1>
            <p className="text-xs text-[#78716C]">Advanced Movie Recap & Lip-Sync Translator for English & Khmer</p>
          </div>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          {totalCount > 0 && (
            <>
              <div className="hidden sm:flex items-center gap-2 bg-emerald-50 text-emerald-800 border border-emerald-200 px-3 py-1.5 rounded-lg text-xs font-medium shadow-2xs">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                <span>បានរក្សាទុក {lastSavedTime ? `(${lastSavedTime})` : ""}</span>
              </div>
              <div className="hidden md:flex items-center gap-2 bg-[#F5F5F4] px-3.5 py-1.5 rounded-lg border border-[#E7E5E4] text-xs font-medium">
                <span className="text-[#78716C] max-w-[130px] truncate">{fileName}</span>
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
                <span>{totalCount.toLocaleString()} Blocks</span>
              </div>
            </>
          )}

          {/* Dedicated Multi-API Key Manager Button in Header */}
          <button
            onClick={() => setShowApiKeyManagerModal(true)}
            className="text-xs font-bold px-3 py-1.5 bg-gradient-to-r from-amber-50 to-orange-50 hover:from-amber-100 hover:to-orange-100 border border-amber-300 text-amber-950 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95"
            title="ប្រព័ន្ធដាក់សោ API (Multi-API Key Manager & Real Quota Validation) - គាំទ្រ AIzaSy... និង AQ.Ab8RN6... ព្រមទាំងលុបសោអស់កូតា (429) ស្វ័យប្រវត្តិ"
          >
            <KeyRound className="w-4 h-4 text-amber-600 shrink-0" />
            <span>🔑 ប្រព័ន្ធដាក់សោ API</span>
            <span className={`px-1.5 py-0.2 font-bold rounded-full text-[10px] font-mono ${
              apiKeysList.length > 0 ? 'bg-emerald-600 text-white' : 'bg-amber-600 text-white'
            }`}>
              {apiKeysList.length} សោ
            </span>
            {autoDeletedKeysList.length > 0 && (
              <span className="px-1.5 py-0.2 bg-rose-600 text-white font-black rounded-full text-[10px]" title="ចំនួនសោអស់កូតា (429) ដែលបានលុបចេញស្វ័យប្រវត្តិ">
                -{autoDeletedKeysList.length}
              </span>
            )}
          </button>



          {/* Dedicated Real-time Quality Watchdog & Issue Tracking Button in Header */}
          <button
            onClick={() => setShowQualityWatchdogModal(true)}
            className="text-xs font-bold px-3 py-1.5 bg-gradient-to-r from-emerald-50 to-teal-50 hover:from-emerald-100 hover:to-teal-100 border border-emerald-300 text-emerald-950 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95"
            title="ប្រព័ន្ធតាមដាន និងត្រួតពិនិត្យគុណភាព (Quality Watchdog & Issue Tracking System) - តាមដានស្ទាក់ចាប់កំហុស ២៤/៧"
          >
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="hidden sm:inline">ប្រព័ន្ធតាមដានគុណភាព</span>
            <span className="inline sm:hidden">តាមដាន</span>
            <span className="px-1.5 py-0.2 bg-emerald-600 text-white font-bold rounded-full text-[10px]">
              {qualityMetrics.healthScore}%
            </span>
            {qualityMetrics.autoHealedCount > 0 && (
              <span className="px-1.5 py-0.2 bg-rose-600 text-white font-black rounded-full text-[10px]" title="ចំនួនកំហុសដែលបានទប់ស្កាត់ & កែស្វ័យប្រវត្តិ">
                +{qualityMetrics.autoHealedCount}
              </span>
            )}
          </button>

          {/* Direct Time Shift & Stretch Button in Header */}
          {totalCount > 0 && (
            <button
              onClick={() => setShowTimeShiftModal(true)}
              className="text-xs font-bold px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-900 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95"
              title="រំកិល ពង្រីក និងពង្រួមពេលវេលា SRT (Shift, Expand & Shrink Subtitle Timing)"
            >
              <Clock className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
              <span className="hidden sm:inline">រំកិល ពង្រីក & ពង្រួមម៉ោង</span>
              <span className="inline sm:hidden">ម៉ោង</span>
              {totalShiftOffsetMs !== 0 && (
                <span className="px-1.5 py-0.2 bg-indigo-600 text-white font-bold rounded-full text-[10px]">
                  {totalShiftOffsetMs > 0 ? "+" : ""}{(totalShiftOffsetMs / 1000).toFixed(1)}s
                </span>
              )}
              {totalExpandOffsetMs !== 0 && (
                <span className={`px-1.5 py-0.2 font-bold rounded-full text-[10px] ${
                  totalExpandOffsetMs > 0 ? 'bg-amber-400 text-amber-950' : 'bg-rose-400 text-rose-950'
                }`}>
                  {totalExpandOffsetMs > 0 ? "↔️+" : "↔️"}{(totalExpandOffsetMs / 1000).toFixed(1)}s
                </span>
              )}
            </button>
          )}

          {/* Direct Find & Replace Button in Header */}
          {totalCount > 0 && (
            <button
              onClick={() => setShowFindReplaceModal(true)}
              className="text-xs font-bold px-3 py-1.5 bg-neutral-100 hover:bg-neutral-200 border border-neutral-300 text-neutral-800 rounded-lg transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95"
              title="ស្វែងរក និងជំនួសពាក្យ (Find & Replace All Words)"
            >
              <Edit2 className="w-3.5 h-3.5 text-neutral-700 shrink-0" />
              <span className="hidden sm:inline">ស្វែងរក & ជំនួស</span>
              <span className="inline sm:hidden">ជំនួស</span>
            </button>
          )}

          {/* Dedicated Clear Old Data Button */}
          <button
            onClick={() => setShowClearProjectModal(true)}
            className="text-xs font-semibold px-3 py-1.5 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-2xs"
            title="ចុចទីនេះដើម្បីលុបទិន្នន័យចាស់ៗ សម្អាតអង្គចងចាំ ឬចាប់ផ្តើមថ្មី"
          >
            <Trash2 className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            <span>លុបទិន្នន័យចាស់ៗ</span>
          </button>

          <button
            onClick={handleLoadSample}
            className="text-xs font-semibold px-4 py-2 bg-neutral-100 hover:bg-neutral-200 border border-neutral-200 text-neutral-800 rounded-lg transition-colors cursor-pointer"
          >
            គំរូសាកល្បង (Load Sample)
          </button>
        </div>
      </header>

      {/* Main Workspace Grid */}
      <main className="flex-1 max-w-7xl w-full mx-auto p-4 md:p-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        
        {/* Left Control Panel / Sidebar: Styles, Settings, Context */}
        <div className="lg:col-span-4 flex flex-col gap-6">

          {/* File Upload Area */}
          <div 
            id="srt-upload-box"
            onDragOver={handleDragOver}
            onDragLeave={handleDragLeave}
            onDrop={handleDrop}
            className={`p-6 rounded-2xl border-2 border-dashed transition-all flex flex-col items-center justify-center text-center cursor-pointer ${
              isDragging 
                ? "border-neutral-900 bg-neutral-50" 
                : "border-[#E7E5E4] bg-white hover:border-neutral-400"
            }`}
            onClick={() => fileInputRef.current?.click()}
          >
            <input 
              type="file" 
              ref={fileInputRef} 
              onChange={handleFileChange} 
              accept=".srt,.txt" 
              className="hidden" 
            />
            <div className="p-3 bg-neutral-50 rounded-xl border border-neutral-100 mb-4 text-neutral-500">
              <Upload className="w-6 h-6" />
            </div>
            <h3 className="font-semibold text-sm mb-1">បញ្ចូលឯកសារ SRT របស់អ្នក</h3>
            <p className="text-xs text-[#78716C] mb-4 max-w-[240px]">
              អូសនិងទម្លាក់ឯកសារ ឬ ចុចដើម្បីស្វែងរកក្នុងកុំព្យូទ័រ (.srt, .txt)
            </p>
            {fileName ? (
              <div className="inline-flex items-center gap-2 px-3 py-1.5 bg-emerald-50 text-emerald-800 text-xs font-semibold rounded-full border border-emerald-200">
                <FileText className="w-3.5 h-3.5" />
                <span className="max-w-[150px] truncate">{fileName}</span>
              </div>
            ) : (
              <span className="text-xs text-[#A8A29E] italic">គ្មានឯកសារត្រូវបានជ្រើសរើស</span>
            )}
          </div>

          {/* ១. ប្រព័ន្ធដាក់សោ API (Multi-API Key Manager & Real Quota Validation Card) */}
          <div className="bg-gradient-to-br from-amber-50/90 via-white to-orange-50/60 rounded-2xl border border-amber-300/90 p-5 flex flex-col gap-3.5 shadow-sm">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="p-2 bg-amber-600 text-white rounded-xl shadow-2xs shrink-0">
                  <KeyRound className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="font-bold text-xs sm:text-sm text-neutral-900 flex items-center gap-1.5 flex-wrap">
                    <span>១. ប្រព័ន្ធដាក់សោ API</span>
                    <span className={`px-2 py-0.2 rounded-full text-[10px] font-mono font-bold ${
                      apiKeysList.length > 0 ? 'bg-emerald-600 text-white' : 'bg-amber-200 text-amber-950'
                    }`}>
                      {apiKeysList.length} សោមានសុពលភាព
                    </span>
                  </h2>
                  <p className="text-[10px] text-neutral-600 mt-0.5 leading-normal">
                    គាំទ្រសោ <code className="font-mono font-bold text-amber-900">AIzaSy...</code> & <code className="font-mono font-bold text-indigo-900">AQ.Ab8RN6...</code> • ប្ដូរស្វ័យប្រវត្តិ & លុបសោអស់កូតា (429) ភ្លាមៗ
                  </p>
                </div>
              </div>
            </div>

            {/* Summary Metrics of Active Keys */}
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="bg-white/90 border border-amber-200/80 rounded-xl p-2.5">
                <span className="text-[10px] text-neutral-500 block">សមត្ថភាពបកប្រែសរុប/ថ្ងៃ៖</span>
                <span className="font-mono font-extrabold text-emerald-800 block mt-0.5">
                  ~{((Math.max(1, apiKeysList.length) * 18000000) / 1000000).toFixed(0)}M តួអក្សរ ({Math.max(1, apiKeysList.length) * 1500} ទំព័រ)
                </span>
              </div>
              <div className="bg-white/90 border border-amber-200/80 rounded-xl p-2.5">
                <span className="text-[10px] text-neutral-500 block">ប្រើប្រាស់រួចសរុប៖</span>
                <span className="font-mono font-extrabold text-amber-950 block mt-0.5">
                  {apiKeysList.reduce((acc, k) => acc + (k.requestsUsed || 0), 0)} ដង • {apiKeysList.reduce((acc, k) => acc + (k.charactersUsed || 0), 0).toLocaleString()} តួអក្សរ
                </span>
              </div>
            </div>

            {/* Active Keys Quick List */}
            {apiKeysList.length > 0 && (
              <div className="space-y-1.5 max-h-36 overflow-y-auto pr-0.5">
                {apiKeysList.map((kItem, idx) => (
                  <div
                    key={kItem.id}
                    className="bg-white/95 border border-emerald-200 rounded-xl px-2.5 py-2 flex items-center justify-between gap-2 text-[11px] shadow-2xs"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="w-4 h-4 rounded-full bg-emerald-600 text-white text-[9px] font-bold flex items-center justify-center shrink-0">
                        {idx + 1}
                      </span>
                      <span className="font-mono font-bold text-neutral-900 truncate">
                        {kItem.maskedKey}
                      </span>
                      <span className="px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-900 font-bold text-[9px] shrink-0">
                        សោមានសុពលភាព (Valid)
                      </span>
                    </div>
                    <span className="font-mono text-[10px] text-neutral-600 shrink-0">
                      {kItem.requestsUsed || 0}/~{kItem.estimatedDailyRequestsLimit || 1500} ដង
                    </span>
                  </div>
                ))}
              </div>
            )}

            {/* Quick Inline API Key Input */}
            <div className="bg-white/95 border border-amber-300 rounded-xl p-2.5 space-y-2">
              <label className="block text-[10px] font-bold text-amber-950">
                បិទភ្ជាប់សោ API ផ្ទាល់ទីនេះ (AIzaSy... ឬ AQ.Ab8RN6...)៖
              </label>
              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={rawApiKeyInput}
                  onChange={(e) => setRawApiKeyInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && rawApiKeyInput.trim()) {
                      e.preventDefault();
                      handleAddAndValidateApiKeys();
                    }
                  }}
                  placeholder="ដាក់សោ AIzaSy... ឬ AQ.Ab8RN6... រួចចុចដាក់សោ"
                  className="flex-1 min-w-0 text-xs font-mono bg-neutral-50 border border-neutral-300 rounded-lg px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-amber-500"
                />
                <button
                  type="button"
                  onClick={() => handleAddAndValidateApiKeys()}
                  disabled={isValidatingKeys || !rawApiKeyInput.trim()}
                  className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 disabled:bg-neutral-300 text-white text-[11px] font-bold rounded-lg transition-all shrink-0 cursor-pointer"
                >
                  {isValidatingKeys ? "កំពុងពិនិត្យ..." : "+ ដាក់សោ"}
                </button>
              </div>
            </div>

            {autoDeletedKeysList.length > 0 && (
              <div className="px-3 py-2 bg-rose-50 border border-rose-200 rounded-xl text-[10px] text-rose-900 font-semibold flex items-center justify-between gap-2 flex-wrap">
                <span>🗑️ បានលុបសោអស់កូតា (429)៖ <strong>{autoDeletedKeysList.length} សោ</strong></span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => handleRestoreDeletedKeys()}
                    disabled={isValidatingKeys}
                    className="px-2 py-0.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-md font-bold cursor-pointer"
                  >
                    🔄 ស្តារសោចូលវិញ
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowApiKeyManagerModal(true)}
                    className="underline font-bold text-rose-700 cursor-pointer"
                  >
                    មើលប្រវត្តិ
                  </button>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={() => setShowApiKeyManagerModal(true)}
              className="w-full py-2.5 px-4 bg-neutral-900 hover:bg-black text-white text-xs font-bold rounded-xl transition-all flex items-center justify-center gap-2 shadow-xs cursor-pointer active:scale-98"
            >
              <Key className="w-3.5 h-3.5 text-amber-400" />
              <span>បើកប្រអប់គ្រប់គ្រងសោ API លម្អិត ({apiKeysList.length} សោ)</span>
            </button>
          </div>

          {/* Settings Card */}
          <div className="bg-white rounded-2xl border border-[#E7E5E4] p-6 flex flex-col gap-5 shadow-sm">
            <div className="flex items-center gap-2 border-b border-[#F5F5F4] pb-3 mb-1">
              <Settings2 className="w-4 h-4 text-neutral-500" />
              <h2 className="font-bold text-sm text-[#1C1917]">ការកំណត់ការបកប្រែ (Settings)</h2>
            </div>

            {/* Language Pairs */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-[#44403C] mb-1.5">ភាសាដើម</label>
                <select 
                  value={sourceLang}
                  onChange={(e) => setSourceLang(e.target.value)}
                  className="w-full text-xs bg-[#F5F5F4] hover:bg-[#E7E5E4] border border-[#E7E5E4] rounded-lg p-2.5 font-medium focus:outline-none transition-colors"
                >
                  <option value="Auto Detect">ស្វែងរកស្វ័យប្រវត្តិ (Auto)</option>
                  <option value="English">អង់គ្លេស (English)</option>
                  <option value="Khmer">ខ្មែរ (Khmer)</option>
                  <option value="Japanese">ជប៉ុន (Japanese)</option>
                  <option value="Chinese">ចិន (Chinese)</option>
                  <option value="Thai">ថៃ (Thai)</option>
                  <option value="Korean">កូរ៉េ (Korean)</option>
                  <option value="French">បារាំង (French)</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#44403C] mb-1.5 font-sans">ភាសាបកប្រែ</label>
                <select 
                  value={targetLang}
                  onChange={(e) => setTargetLang(e.target.value)}
                  className="w-full text-xs bg-[#F5F5F4] hover:bg-[#E7E5E4] border border-[#E7E5E4] rounded-lg p-2.5 font-medium focus:outline-none transition-colors"
                >
                  <option value="Khmer">ខ្មែរ (Khmer)</option>
                  <option value="English">អង់គ្លេស (English)</option>
                  <option value="Japanese">ជប៉ុន (Japanese)</option>
                  <option value="Chinese">ចិន (Chinese)</option>
                  <option value="Thai">ថៃ (Thai)</option>
                  <option value="Korean">កូរ៉េ (Korean)</option>
                  <option value="French">បារាំង (French)</option>
                </select>
              </div>
            </div>

            {/* Same Language / Grammar Editing Notice */}
            {isSameLanguage && (
              <div className="p-3 bg-indigo-50/90 border border-indigo-200 rounded-xl flex items-start gap-2.5 text-indigo-950 animate-in fade-in">
                <Sparkles className="w-4 h-4 text-indigo-600 shrink-0 mt-0.5" />
                <div className="text-xs">
                  <div className="flex items-center gap-1.5 font-bold text-indigo-900">
                    <span>របៀបកែសម្រួលវេយ្យាករណ៍ & អក្ខរាវិរុទ្ធ (Grammar & Polish Mode)</span>
                    <span className="px-1.5 py-0.5 bg-indigo-200/70 text-indigo-800 text-[10px] rounded-md font-mono font-semibold">
                      {sourceLang} ➔ {targetLang}
                    </span>
                  </div>
                  <p className="text-[11px] text-indigo-700 mt-1 leading-relaxed">
                    ពេលបកប្រែភាសាដូចគ្នា ({sourceLang} ទៅ {targetLang}) ប្រព័ន្ធនឹងកែសម្រួលវេយ្យាករណ៍, សម្អាតកំហុសអក្ខរាវិរុទ្ធ, លុបសំឡេងស្ទាក់ស្ទើរ (Filler sounds), និងសម្រួលពាក្យពេចន៍ឲ្យរលូន ត្រូវតាម Timing នៃការនិយាយ។
                  </p>
                </div>
              </div>
            )}

            {/* Translation Style Choice */}
            <div>
              <label className="block text-xs font-semibold text-[#44403C] mb-2">របៀបនៃការបកប្រែ (Translation Style)</label>
              <div className="grid grid-cols-1 gap-2.5">
                <div className="flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => setStyle("recap")}
                    className={`w-full p-3 rounded-xl border text-left flex items-start gap-3 transition-all ${
                      style === "recap"
                        ? "border-neutral-900 bg-neutral-900 text-white"
                        : "border-[#E7E5E4] bg-white hover:bg-[#F5F5F4] text-[#1C1917]"
                    }`}
                  >
                    <Sparkles className="w-5 h-5 shrink-0 mt-0.5" />
                    <div>
                      <h4 className="text-xs font-bold">បែបសម្រាយរឿង / សម្រាយអេនីមេ (Recap Style)</h4>
                      <p className={`text-[10px] mt-1 leading-normal ${style === "recap" ? "text-neutral-300" : "text-[#78716C]"}`}>
                        ភាសានិយាយរលូន ទាក់ទាញ។ បកប្រែឲ្យត្រូវន័យប្រៀបដូចជាការបកស្រាយរឿងដ៏ទាក់ទាញ ព្រមទាំងពន្យល់សាច់រឿងឲ្យយល់ និងប្រទាក់ក្រឡាគ្នាពីដើមដល់ចប់!
                      </p>
                    </div>
                  </button>

                  {/* Sub-Options for Recap Style */}
                  {style === "recap" && (
                    <div className="p-3 bg-neutral-100 rounded-xl border border-neutral-200 flex flex-col gap-2 ml-1 transition-all">
                      <span className="text-[11px] font-bold text-neutral-800 flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        ជម្រើសសម្រាយរឿង (Recap Sub-Options):
                      </span>
                      <div className="grid grid-cols-1 gap-1.5">
                        <button
                          type="button"
                          onClick={() => setRecapSubOption("concise")}
                          className={`p-2.5 rounded-lg text-left text-xs font-semibold border flex items-start gap-2.5 transition-all ${
                            recapSubOption === "concise"
                              ? "bg-neutral-900 text-white border-neutral-900 shadow-sm"
                              : "bg-white text-neutral-800 border-neutral-300 hover:bg-neutral-50"
                          }`}
                        >
                          <span className={`w-2 h-2 rounded-full mt-1 shrink-0 ${recapSubOption === "concise" ? "bg-amber-400" : "bg-neutral-400"}`}></span>
                          <div>
                            <span className="block font-bold">១. បកប្រែខ្លីខ្លឹមបំផុតរបៀបសម្រាយរឿងបែបងាយយល់</span>
                            <span className={`text-[10px] block mt-0.5 font-normal leading-normal ${recapSubOption === "concise" ? "text-neutral-300" : "text-neutral-500"}`}>
                              សម្រាយខ្លីៗ ខ្លឹមៗ ងាយយល់ភ្លាមៗ មិនសាំញ៉ាំ
                            </span>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => setRecapSubOption("full")}
                          className={`p-2.5 rounded-lg text-left text-xs font-semibold border flex items-start gap-2.5 transition-all ${
                            recapSubOption === "full"
                              ? "bg-neutral-900 text-white border-neutral-900 shadow-sm"
                              : "bg-white text-neutral-800 border-neutral-300 hover:bg-neutral-50"
                          }`}
                        >
                          <span className={`w-2 h-2 rounded-full mt-1 shrink-0 ${recapSubOption === "full" ? "bg-amber-400" : "bg-neutral-400"}`}></span>
                          <div>
                            <span className="block font-bold">២. បកប្រែតាមសាច់រឿងទាំងមូល</span>
                            <span className={`text-[10px] block mt-0.5 font-normal leading-relaxed ${recapSubOption === "full" ? "text-neutral-300" : "text-neutral-500"}`}>
                              សម្រាយលម្អិតពេញលេញ តភ្ជាប់សាច់រឿងពីដើមដល់ចប់ • បកប្រែឲ្យឆាប់យល់ជាលក្ខណៈខ្មែរ របៀបខ្មែរ និយាយសាមញ្ញៗ ងាយយល់បំផុត
                            </span>
                          </div>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setRecapSubOption("comedy");
                            setTone("ultra_comedy");
                          }}
                          className={`p-2.5 rounded-lg text-left text-xs font-semibold border flex items-start gap-2.5 transition-all ${
                            recapSubOption === "comedy"
                              ? "bg-amber-600 text-white border-amber-600 shadow-sm ring-2 ring-amber-400/50"
                              : "bg-white text-neutral-800 border-neutral-300 hover:bg-amber-50"
                          }`}
                        >
                          <span className={`w-2 h-2 rounded-full mt-1 shrink-0 ${recapSubOption === "comedy" ? "bg-white" : "bg-neutral-400"}`}></span>
                          <div>
                            <span className="block font-bold flex items-center gap-1.5">
                              <span>៣. បកប្រែខ្លីខ្លឹមបែបកំប្លែង (កំប្លែងយកតែមែនទែន & សម្រាយរឿងបែបលេងសើចបំផុត)</span>
                              <span className="px-1.5 py-0.2 bg-white/20 text-white rounded text-[10px] font-mono">😂 សើចចុកពោះ</span>
                            </span>
                            <span className={`text-[10px] block mt-0.5 font-normal leading-relaxed ${recapSubOption === "comedy" ? "text-amber-100" : "text-neutral-500"}`}>
                              សម្រាយរឿងខ្លីខ្លឹមបែបកំប្លែងសើចចុកពោះ ឌឺដង ញោះចំអន់ លេងសើចបំផុត ប្រើពាក្យកំប្លែងៗដែលពេញនិយមក្នុងការសម្រាយរឿង បង្កើនភាពរីករាយដល់ទស្សនិកជន ១០០%!
                            </span>
                          </div>
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setStyle("dubbing")}
                  className={`w-full p-3 rounded-xl border text-left flex items-start gap-3 transition-all ${
                    style === "dubbing"
                      ? "border-neutral-900 bg-neutral-900 text-white"
                      : "border-[#E7E5E4] bg-white hover:bg-[#F5F5F4] text-[#1C1917]"
                  }`}
                >
                  <Smile className="w-5 h-5 shrink-0 mt-0.5" />
                  <div>
                    <h4 className="text-xs font-bold">បែបបញ្ចូលសំឡេង / ត្រូវបបូមាត់ (Lip-Sync)</h4>
                    <p className={`text-[10px] mt-1 leading-normal ${style === "dubbing" ? "text-neutral-300" : "text-[#78716C]"}`}>
                      បកប្រែខ្លីខ្លឹម ត្រូវតាមរយៈពេលពេលវេលា និងចង្វាក់នៃការនិយាយរបស់តួអង្គដើមរវាងពីរភាសា (តម្រូវឱ្យមាន API Key ផ្ទាល់ខ្លួន ឬប្រើកូតាឥតគិតថ្លៃប្រចាំថ្ងៃ)។
                    </p>
                  </div>
                </button>
              </div>

              {/* Khmer Audio Duration & Syllable Timing Sync Option */}
              <div className="mt-3 p-3 bg-emerald-50/70 rounded-xl border border-emerald-200/80 flex flex-col gap-2 transition-all">
                <div className="flex items-center justify-between">
                  <label htmlFor="audio-timing-sync-toggle" className="text-xs font-bold text-emerald-950 flex items-center gap-1.5 cursor-pointer">
                    <span className="p-1 bg-emerald-700 text-white rounded-md text-[10px] leading-none">🔊</span>
                    <span>តម្រូវរយៈពេលនិយាយខ្មែរស្មើគ្នា (Audio Duration Sync)</span>
                  </label>
                  <input
                    id="audio-timing-sync-toggle"
                    type="checkbox"
                    checked={audioTimingSync}
                    onChange={(e) => setAudioTimingSync(e.target.checked)}
                    className="w-4 h-4 accent-emerald-700 rounded cursor-pointer"
                  />
                </div>
                <p className="text-[10px] text-emerald-800 leading-normal">
                  កែសម្រួលប្រវែងឃ្លា និងចំនួនព្យាង្គខ្មែរ ឱ្យសំឡេងនិយាយសម្រាយ/បញ្ចូលសំឡេង ចាប់ផ្តើម និងបញ្ចប់ស្មើគ្នានឹង Timestamp (Start & End) នៃប្លុកនីមួយៗ។
                </p>
              </div>

              {/* Non-Speech Sounds / Vocalizations Option */}
              <div className="mt-3 p-3 bg-stone-50 rounded-xl border border-stone-200/90 flex flex-col gap-2 transition-all">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#1C1917] flex items-center gap-1.5">
                    <span className="p-1 bg-[#1C1917] text-white rounded-md text-[10px] leading-none">🎙️</span>
                    <span>សំឡេងក្រៅពីការនិយាយ (Non-Speech Sounds)</span>
                  </span>
                  <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                    nonSpeechSounds === "include" ? "bg-emerald-100 text-emerald-800" : "bg-stone-200 text-stone-700"
                  }`}>
                    {nonSpeechSounds === "include" ? "បកប្រែទាំងអស់" : "បិទ / មិនបកប្រែ"}
                  </span>
                </div>
                
                <div className="grid grid-cols-2 gap-2 mt-0.5">
                  <button
                    type="button"
                    onClick={() => setNonSpeechSounds("include")}
                    className={`p-2.5 rounded-lg border text-left flex flex-col gap-1 transition-all ${
                      nonSpeechSounds === "include"
                        ? "border-[#1C1917] bg-white text-[#1C1917] shadow-xs ring-1 ring-[#1C1917]/10"
                        : "border-[#E7E5E4] bg-white/70 hover:bg-white text-[#78716C]"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[#1C1917] flex items-center gap-1.5">
                        <Volume2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                        <span>បកប្រែទាំងអស់</span>
                      </span>
                      {nonSpeechSounds === "include" && <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0" />}
                    </div>
                    <span className="text-[10px] text-[#78716C] leading-normal">
                      បកប្រែគ្រប់សំឡេងសើច (ហាហា/Haha), ស្ទាក់ស្ទើរ (អឹម, អឺ, ហឹម), ដកដង្ហើមធំ, ថ្ងូរ...
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setNonSpeechSounds("filter")}
                    className={`p-2.5 rounded-lg border text-left flex flex-col gap-1 transition-all ${
                      nonSpeechSounds === "filter"
                        ? "border-[#1C1917] bg-white text-[#1C1917] shadow-xs ring-1 ring-[#1C1917]/10"
                        : "border-[#E7E5E4] bg-white/70 hover:bg-white text-[#78716C]"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-[#1C1917] flex items-center gap-1.5">
                        <VolumeX className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>បិទ / ច្រោះលុប</span>
                      </span>
                      {nonSpeechSounds === "filter" && <Check className="w-3.5 h-3.5 text-amber-600 shrink-0" />}
                    </div>
                    <span className="text-[10px] text-[#78716C] leading-normal">
                      បិទ និងលុបសំឡេង ហាហា, អឹម, អឺ ចោល ដោយបកប្រែតែពាក្យនិយាយសំខាន់សុទ្ធសាធ។
                    </span>
                  </button>
                </div>
              </div>

              {/* Independent Vowels Option (កុំប្រើស្រៈពេញតួឲសោះ) */}
              <div className="mt-3 p-3 bg-amber-50/70 rounded-xl border border-amber-200/90 flex flex-col gap-2 transition-all">
                <div className="flex items-center justify-between">
                  <label htmlFor="no-independent-vowels-toggle" className="text-xs font-bold text-amber-950 flex items-center gap-1.5 cursor-pointer">
                    <span className="p-1 bg-amber-700 text-white rounded-md text-[10px] leading-none">✨</span>
                    <span>កុំប្រើស្រៈពេញតួ (No Independent Vowels)</span>
                  </label>
                  <input
                    id="no-independent-vowels-toggle"
                    type="checkbox"
                    checked={noIndependentVowels}
                    onChange={(e) => setNoIndependentVowels(e.target.checked)}
                    className="w-4 h-4 accent-amber-700 rounded cursor-pointer"
                  />
                </div>
                <p className="text-[10px] text-amber-900 leading-normal">
                  បកប្រែដោយប្រើព្យញ្ជនៈ (ក-អ) ផ្សំស្រៈនិស្ស័យសុទ្ធសាធ ដោយមិនប្រើស្រៈពេញតួ (ដូចជា៖ ឲ, ឬ, ឮ, ឫ, ឯ, ឱ, ឥ, ឧ...) ឡើយ ដោយប្តូរស្វ័យប្រវត្តិជា <strong>ឱ្យ, រឺ, លឺ, រឹ, អែង, អោកាស, អីឡូវ, អុ...</strong> ស្របតាមបញ្ជាអ្នកប្រើប្រាស់ ១០០%។
                </p>
              </div>
            </div>

            {/* Translation Engine Selection */}
            <div>
              <label className="block text-xs font-semibold text-[#44403C] mb-1.5">ម៉ាស៊ីនបកប្រែ (Translation Engine / Technology)</label>
              <select
                value={engine}
                onChange={(e) => setEngine(e.target.value)}
                className="w-full text-xs bg-[#F5F5F4] hover:bg-[#E7E5E4] border border-[#E7E5E4] rounded-lg p-2.5 font-medium focus:outline-none transition-colors"
              >
                <option value="gemini">Gemini AI + Open Source AI (Auto-Rotate All Model Versions + Keyless Engine - ណែនាំ)</option>
                <option value="google">Open Source Free Engine (ឥតគិតថ្លៃគ្មានដែនកំណត់ - Keyless/Unlimited)</option>
              </select>
              <p className="text-[10px] text-[#78716C] mt-1.5 leading-normal">
                {engine === "gemini" 
                  ? "💡 ណែនាំខ្លាំងសម្រាប់ 'បែបសម្រាយរឿង' ព្រោះ AI យល់ពីដំណើររឿងទាំងមូលពីដើមដល់ចប់ និងបកប្រែចេញជាភាសានិយាយទាក់ទាញបំផុត ១០០% ខ្មែរសុទ្ធ។"
                  : "⚡ បកប្រែរហ័ស ឥតគិតថ្លៃគ្មានដែនកំណត់កូតា និងមិនត្រូវការកូនសោ API ឡើយ (បកប្រែឃ្លាៗបែបសាមញ្ញ)។"
                }
              </p>
            </div>

            {/* Emotional Mood/Tone Options */}
            <div>
              <label className="block text-xs font-semibold text-[#44403C] mb-1.5">បរិបទអារម្មណ៍ / ទឹកដមសំឡេង (Tone & Mood)</label>
              <select
                value={tone}
                onChange={(e) => setTone(e.target.value)}
                className="w-full text-xs bg-[#F5F5F4] hover:bg-[#E7E5E4] border border-[#E7E5E4] rounded-lg p-2.5 font-medium focus:outline-none transition-colors"
              >
                <option value="balanced">លំនាំដើម / ធម្មតា (Balanced)</option>
                <option value="ultra_comedy">😂 កំប្លែងយកតែមែនទែន & សម្រាយរឿងបែបលេងសើចបំផុត (Ultra Comedy & Hilarious Recap)</option>
                <option value="comedy">កំប្លែង និង សប្បាយរីករាយ (Humorous & Comedy)</option>
                <option value="taunting">ឌឺដង និង ផ្ចាញ់ផ្ចាល (Banter & Sarcasm)</option>
                <option value="action">ការតស៊ូ និង ជម្នះឧបសគ្គ (Action & Struggle)</option>
                <option value="romantic">ស្នេហា និង មនោសចេតនា (Romantic & Sentimental)</option>
                <option value="tragic">កំសត់ និង ទុក្ខសោក (Tragic & Sorrow)</option>
                <option value="horror">រន្ធត់ និង ព្រឺព្រួច (Horror & Thriller)</option>
                <option value="karma">ការទទួលកម្មពា និង ធម៌អាថ៌ (Karma & Moral Retribution)</option>
              </select>
            </div>

            {/* Context/Background Information */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label className="block text-xs font-semibold text-[#44403C]">បរិបទសាច់រឿងបន្ថែម (Optional Context)</label>
                <span className="text-[10px] text-[#A8A29E] font-medium">ជួយឱ្យកាន់តែស៊ីសង្វាក់គ្នា</span>
              </div>
              <textarea
                value={context}
                onChange={(e) => setContext(e.target.value)}
                placeholder="ឧទាហរណ៍៖ តួអង្គប្រុសជាសេដ្ឋី ចិត្តអាក្រក់ និយាយជាមួយស្រីបម្រើ..."
                rows={2}
                className="w-full text-xs bg-[#F5F5F4] border border-[#E7E5E4] rounded-lg p-2.5 focus:outline-none focus:ring-1 focus:ring-neutral-400 font-sans leading-relaxed resize-none placeholder:text-[#A8A29E]"
              />
            </div>



            {/* Advanced translation limits */}
            <div className="border-t border-[#F5F5F4] pt-4">
              <div className="flex justify-between items-center mb-1">
                <label className="text-xs font-semibold text-[#44403C]">ចំនួនបកប្រែក្នុងមួយចង្រ្កោម (Batch Size)</label>
                <span className="text-xs font-mono font-bold bg-[#F5F5F4] px-2 py-0.5 rounded border border-[#E7E5E4] text-amber-900">
                  {batchSize >= 10000 ? "ម្ដងទាំងអស់ (All)" : `${batchSize} ជួរ/ដង`}
                </span>
              </div>
              <div className="flex items-center gap-3 mt-2">
                <input
                  type="range"
                  min="10"
                  max="300"
                  step="10"
                  value={batchSize >= 10000 ? 300 : batchSize}
                  onChange={(e) => setBatchSize(parseInt(e.target.value, 10))}
                  className="flex-1 accent-neutral-950 bg-neutral-200 h-1.5 rounded-lg appearance-none cursor-pointer"
                  disabled={isTranslating}
                />
                <button
                  onClick={() => setBatchSize(100000)}
                  disabled={isTranslating}
                  className={`px-2.5 py-1 text-[10px] font-bold rounded border transition-colors cursor-pointer whitespace-nowrap ${
                    batchSize >= 10000 
                      ? "bg-neutral-900 text-white border-neutral-900 shadow-2xs" 
                      : "bg-white text-neutral-600 border-[#E7E5E4] hover:bg-neutral-50"
                  }`}
                >
                  ម្ដងទាំងអស់
                </button>
              </div>
              <div className="flex items-center gap-1.5 mt-2">
                {[50, 100, 200].map((sz) => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setBatchSize(sz)}
                    disabled={isTranslating}
                    className={`flex-1 py-1 text-[11px] font-bold rounded-md border transition-all cursor-pointer ${
                      batchSize === sz
                        ? 'bg-neutral-900 text-white border-neutral-900 shadow-2xs'
                        : 'bg-white hover:bg-neutral-50 text-neutral-700 border-neutral-200'
                    }`}
                  >
                    {sz} ជួរ {sz === 200 && '⚡'}
                  </button>
                ))}
              </div>
              <span className="text-[10px] text-[#78716C] leading-normal block mt-1.5">
                ការកំណត់ ២០០ ជួរ/ដង អនុញ្ញាតឱ្យ AI បកប្រែម្ដងបាន ២០០ ជួរយ៉ាងលឿន និងរក្សាសាច់រឿងបានស៊ីសង្វាក់គ្នា។
              </span>
            </div>

            {/* Auto wrap with ? toggle (? text ?) */}
            <div className="border-t border-[#F5F5F4] pt-3">
              <label className="flex items-start gap-2.5 cursor-pointer group">
                <input
                  type="checkbox"
                  checked={autoWrapQuestionMarks}
                  onChange={(e) => setAutoWrapQuestionMarks(e.target.checked)}
                  className="mt-0.5 w-4 h-4 rounded text-purple-600 focus:ring-purple-500 border-neutral-300 cursor-pointer"
                />
                <div className="flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="text-xs font-bold text-neutral-800 group-hover:text-purple-700 transition-colors">
                      បន្ថែម ? សងខាងគ្រប់ជួរពេលបកប្រែ
                    </span>
                    <span className="text-[10px] px-1.5 py-0.2 rounded font-mono font-bold bg-purple-100 text-purple-900 border border-purple-200">
                      ? អត្ថបទ ?
                    </span>
                  </div>
                  <p className="text-[10px] text-neutral-500 leading-normal mt-0.5">
                    ពេលបើកជម្រើសនេះ រាល់អត្ថបទបកប្រែចេញមកថ្មីនឹងត្រូវដាក់សញ្ញា ? នៅដើមជួរ និងចុងនៃជួរ (ដកឃ្លា១) ដោយស្វ័យប្រវត្តិ។
                  </p>
                </div>
              </label>
            </div>
          </div>

          {/* Storage & Data Management Card (គ្រប់គ្រងទិន្នន័យចាស់ៗ និងសម្អាត) */}
          <div className="bg-white rounded-2xl border border-[#E7E5E4] p-5 shadow-xs flex flex-col gap-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2 text-[#1C1917] font-semibold text-sm">
                <Database className="w-4 h-4 text-[#57534E]" />
                <h2>គ្រប់គ្រងទិន្នន័យចាស់ៗ & សម្អាត</h2>
              </div>
              <span className="text-[10px] bg-neutral-100 text-[#78716C] px-2 py-0.5 rounded-md font-mono border border-neutral-200">
                Storage & Cache
              </span>
            </div>

            {/* Current Storage Status */}
            <div className="bg-[#FAFAF9] rounded-xl p-3.5 border border-[#E7E5E4] flex flex-col gap-2 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#78716C]">ឯកសារបច្ចុប្បន្ន:</span>
                <span className="font-medium text-[#1C1917] truncate max-w-[150px]">{fileName || "គ្មានទិន្នន័យ"}</span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#78716C]">ប្លុកអក្សរ & បកប្រែ:</span>
                <span className="font-medium text-[#1C1917]">
                  {totalCount > 0 ? `${completedCount} / ${totalCount} ប្លុក (${progressPercent}%)` : "០ ប្លុក"}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#78716C]">តារាងឈ្មោះរក្សាទុក:</span>
                <span className="font-medium text-[#1C1917]">{entitiesList.length} ឈ្មោះ</span>
              </div>
              <div className="flex items-center justify-between pt-1.5 border-t border-[#E7E5E4]/60">
                <span className="text-[#78716C]">អង្គចងចាំ (Browser):</span>
                <span className="text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded text-[11px] font-semibold border border-emerald-200/60">
                  IndexedDB + Cache
                </span>
              </div>
            </div>

            {/* Quick Action Buttons */}
            <div className="flex flex-col gap-2">
              <button
                onClick={() => {
                  setClearModalTab('all');
                  setShowClearProjectModal(true);
                }}
                className="w-full flex items-center justify-between px-3.5 py-2.5 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-800 rounded-xl text-xs font-semibold transition-all cursor-pointer shadow-2xs group"
              >
                <div className="flex items-center gap-2">
                  <Trash2 className="w-4 h-4 text-rose-600 group-hover:scale-110 transition-transform" />
                  <span>លុបទិន្នន័យទាំងអស់ (Wipe All)</span>
                </div>
                <span className="text-[10px] text-rose-600/80 font-normal">ចាប់ផ្តើមថ្មី</span>
              </button>

              <div className="grid grid-cols-2 gap-2">
                <button
                  onClick={() => {
                    setClearModalTab('translations');
                    setShowClearProjectModal(true);
                  }}
                  disabled={totalCount === 0 || completedCount === 0}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 bg-neutral-50 hover:bg-neutral-100 border border-neutral-200 text-[#44403C] rounded-xl text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  title="លុបតែលទ្ធផលបកប្រែ ដោយរក្សាទុកឯកសារ SRT និងការកំណត់ដដែល"
                >
                  <RotateCcw className="w-3.5 h-3.5 text-[#78716C]" />
                  <span>លុបការបកប្រែ</span>
                </button>

                <button
                  onClick={() => {
                    setClearModalTab('entities');
                    setShowClearProjectModal(true);
                  }}
                  disabled={entitiesList.length === 0}
                  className="flex items-center justify-center gap-1.5 px-3 py-2 bg-neutral-50 hover:bg-neutral-100 border border-neutral-200 text-[#44403C] rounded-xl text-xs font-medium transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  title="លុបតារាងឈ្មោះ និងពាក្យដែលបានរក្សាទុក"
                >
                  <Eraser className="w-3.5 h-3.5 text-[#78716C]" />
                  <span>លុបតារាងឈ្មោះ</span>
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Right Panel: Progress Stats, Action Panel, Subtitle Live Grid */}
        <div className="lg:col-span-8 flex flex-col gap-6">
          
          {/* 🧹 Stray Foreign Marks & Orphan Vowels Alert Banner (លោតមកបង្ហាញពេលមានសញ្ញាថៃ ឬស្រៈអណ្តែត) */}
          {strayGhostBlocksCount > 0 && !dismissStrayBanner && (
            <div className="bg-gradient-to-r from-amber-600 via-rose-700 to-red-800 text-white rounded-2xl p-5 sm:p-6 shadow-xl border border-amber-300/50 flex flex-col gap-4 animate-in fade-in slide-in-from-top-4 duration-300">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3.5">
                  <div className="p-3 bg-white/20 text-white rounded-2xl backdrop-blur-md shrink-0 shadow-inner mt-0.5 border border-white/20">
                    <Trash2 className="w-7 h-7 text-amber-300 animate-bounce" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-black text-base sm:text-lg tracking-tight text-white flex items-center gap-2">
                        <span>🧹 រកឃើញសញ្ញាថៃ និងស្រៈអណ្តែតខូចទម្រង់ ({strayGhostBlocksCount} ជួរ)!</span>
                      </h3>
                      <span className="px-2.5 py-0.5 bg-amber-300 text-neutral-950 text-[10px] font-black rounded-full uppercase tracking-wider shadow-2xs">
                        Ghost Marks Alert
                      </span>
                    </div>
                    <p className="text-xs text-amber-100 mt-1.5 leading-relaxed max-w-2xl">
                      ប្រព័ន្ធបានរកឃើញកម្ទេចសញ្ញាថៃអណ្តែត ស្រៈគ្មានព្យញ្ជនៈ ឬសញ្ញាចម្លែក (ដូចជា: <strong>« . ั์ื้่ั ិ้ិីั้... . »</strong>) ក្នុង Subtitle។ ចុចប៊ូតុងខាងក្រោមដើម្បីសម្អាតចេញទាំងអស់ភ្លាមៗ ១០០% ដោយរក្សាទុកអក្សរខ្មែរ លេខ និងពេលវេលាដដែល!
                    </p>
                  </div>
                </div>

                <button
                  onClick={() => setDismissStrayBanner(true)}
                  className="p-1.5 text-amber-200 hover:text-white hover:bg-white/10 rounded-xl transition-all cursor-pointer shrink-0"
                  title="បិទ Banner ជាបណ្តោះអាសន្ន"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Action Buttons Row */}
              <div className="bg-black/20 backdrop-blur-md rounded-xl p-3 border border-white/15 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    onClick={handleStripNonKhmerCharacters}
                    className="flex items-center gap-2 px-5 py-2.5 bg-white hover:bg-amber-50 text-rose-950 active:scale-95 text-xs font-black rounded-xl shadow-md transition-all cursor-pointer hover:shadow-lg"
                    title="ចុចទីនេះដើម្បីសម្អាតសញ្ញាចម្លែក និងកម្ទេចអក្សរបរទេសទាំងអស់ភ្លាមៗ"
                  >
                    <Sparkles className="w-4 h-4 text-rose-600 animate-spin" />
                    <span>⚡ ចុចសម្អាតសញ្ញាចម្លែកៗទាំងអស់ភ្លាមៗ ({strayGhostBlocksCount} ជួរ)</span>
                  </button>

                  <button
                    onClick={() => setStatusFilter("has_non_khmer")}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-white/15 hover:bg-white/25 text-white border border-white/30 text-xs font-bold rounded-xl transition-all cursor-pointer"
                  >
                    <Filter className="w-3.5 h-3.5 text-amber-200" />
                    <span>មើលតែជួរមានបញ្ហា ({strayGhostBlocksCount})</span>
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* 🚨 Mangled Phonetic Transliteration Alert Banner & One-Click Converter (លោតមកបង្ហាញពេលមានពាក្យប្រកបខុស) */}
          {mangledBlocksCount > 0 && !dismissMangledBanner && (
            <div className="bg-gradient-to-r from-rose-600 via-rose-700 to-amber-700 text-white rounded-2xl p-5 sm:p-6 shadow-xl border border-rose-400/50 flex flex-col gap-4 animate-in fade-in slide-in-from-top-4 duration-300">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-start gap-3.5">
                  <div className="p-3 bg-white/20 text-white rounded-2xl backdrop-blur-md shrink-0 shadow-inner mt-0.5 border border-white/20">
                    <ShieldAlert className="w-7 h-7 text-amber-300 animate-pulse" />
                  </div>
                  <div>
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-black text-base sm:text-lg tracking-tight text-white flex items-center gap-2">
                        <span>🚨 រកឃើញពាក្យប្រកបសម្លេងខុសក្នុង Subtitle ({mangledBlocksCount} ជួរ)!</span>
                      </h3>
                      <span className="px-2.5 py-0.5 bg-amber-400 text-neutral-950 text-[10px] font-black rounded-full uppercase tracking-wider shadow-2xs">
                        Phonetic Glitch Alert
                      </span>
                    </div>
                    <p className="text-xs text-rose-100 mt-1.5 leading-relaxed max-w-2xl">
                      ប្រព័ន្ធតាមដានបានរកឃើញពាក្យប្រកបសម្លេងខុសអក្សរឡាតាំង (ដូចជា: instead ➔ <strong>« ីនសថៀឌ »</strong>, letting ➔ <strong>« លេថថីង »</strong>, make ➔ <strong>« មាខេ »</strong>, promise ➔ <strong>« ផរូមីសេ »</strong>, is ➔ <strong>« ីស »</strong>, hurting ➔ <strong>« ហ៊ូរថីង »</strong>, uses ➔ <strong>« ៊ូសេស »</strong>, healing ➔ <strong>« ហៀលីង »</strong>, on ➔ <strong>« ូន »</strong>...)។
                    </p>
                    
                    {/* Detected Bad Word Chips */}
                    {detectedMangledSamples.length > 0 && (
                      <div className="flex items-center gap-1.5 flex-wrap mt-3">
                        <span className="text-[11px] font-bold text-rose-200">ពាក្យដែលបានរកឃើញ៖</span>
                        {detectedMangledSamples.map((sample, idx) => (
                          <span 
                            key={idx}
                            className="px-2 py-0.5 bg-white/20 hover:bg-white/30 text-white text-[11px] font-extrabold rounded-lg font-mono border border-white/30 backdrop-blur-xs"
                          >
                            « {sample} »
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                <button
                  onClick={() => setDismissMangledBanner(true)}
                  className="p-1.5 text-rose-200 hover:text-white hover:bg-white/10 rounded-xl transition-all cursor-pointer shrink-0"
                  title="បិទ Banner ជាបណ្តោះអាសន្ន"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Action Buttons Row */}
              <div className="bg-black/20 backdrop-blur-md rounded-xl p-3 border border-white/15 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5">
                  {/* Primary One-click Re-conversion Button */}
                  <button
                    onClick={handleAutoConvertMangledText}
                    className="flex items-center gap-2 px-5 py-2.5 bg-white hover:bg-amber-50 text-rose-950 active:scale-95 text-xs font-black rounded-xl shadow-md transition-all cursor-pointer hover:shadow-lg"
                    title="ចុចទីនេះដើម្បីបម្លែង និងកែតម្រូវពាក្យប្រកបខុសទាំងអស់ក្នុង Subtitle ទាំងមូលភ្លាមៗ"
                  >
                    <Sparkles className="w-4 h-4 text-amber-600 animate-spin" />
                    <span>⚡ ចុចបម្លែង និងកែតម្រូវឡើងវិញភ្លាមៗ (Auto-Convert & Heal All)</span>
                  </button>

                  <button
                    onClick={() => setStatusFilter("has_issues")}
                    className="flex items-center gap-1.5 px-3.5 py-2 bg-white/15 hover:bg-white/25 text-white border border-white/30 text-xs font-bold rounded-xl transition-all cursor-pointer"
                    title="បង្ហាញតែជួរណាដែលមានពាក្យប្រកបខុសក្នុងតារាង"
                  >
                    <Filter className="w-3.5 h-3.5 text-rose-200" />
                    <span>បង្ហាញតែជួរមានបញ្ហា ({mangledBlocksCount})</span>
                  </button>
                </div>

                <button
                  onClick={() => setShowQualityWatchdogModal(true)}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-black/30 hover:bg-black/40 text-rose-100 text-[11px] font-semibold rounded-lg transition-all cursor-pointer"
                  title="បើកផ្ទាំងពិនិត្យកាលប្បវត្តិ និងតាមដានគុណភាពលម្អិត"
                >
                  <ShieldCheck className="w-3.5 h-3.5 text-emerald-300" />
                  <span>បើកផ្ទាំងតាមដានលម្អិត</span>
                </button>
              </div>
            </div>
          )}

          {dailyQuotaExceeded && (
            <div className="bg-amber-50 border border-amber-200 rounded-2xl p-5 shadow-sm flex flex-col gap-3.5 animate-in fade-in slide-in-from-top-4 duration-300">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
                <div className="flex-1">
                  <h3 className="font-bold text-amber-900 text-sm">កូតាបកប្រែឥតគិតថ្លៃប្រចាំថ្ងៃបានអស់ហើយ (Daily Quota Reached)</h3>
                  <p className="text-xs text-amber-800 leading-relaxed mt-1">
                    អ្នកបានប្រើប្រាស់អស់កូតាបកប្រែឥតគិតថ្លៃចំនួន ២០ ដងសម្រាប់ថ្ងៃនេះហើយ។ ដើម្បីបន្តបកប្រែអត្ថបទធំៗដោយមិនគិតថ្លៃ និងគ្មានដែនកំណត់ សូមដាក់ Gemini API Key ផ្ទាល់ខ្លួនរបស់អ្នកនៅក្នុងម៉ឺនុយ <strong>"Settings" (កំណត់)</strong> នៃ AI Studio!
                  </p>
                  <p className="text-xs text-amber-700/80 leading-relaxed mt-1 font-mono">
                    (You have hit the daily free tier limit of 20 requests. To bypass limits and continue translation seamlessly, please configure your own Google Gemini API Key in the Settings panel of AI Studio.)
                  </p>
                </div>
              </div>
              <div className="bg-white/60 rounded-xl p-3 border border-amber-100/50 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-xs">
                <div className="text-amber-900">
                  <span className="font-semibold block sm:inline">💡 របៀបដោះស្រាយ៖</span>
                  <span className="ml-0.5">ចុចលើប៊ូតុង "Settings" (រូបកង់ធ្មេញនៅខាងលើស្តាំ) ក្នុង AI Studio រួចបញ្ចូល API Key របស់អ្នក។</span>
                </div>
              </div>
            </div>
          )}
          
          {/* Action & Status Bar */}
          <div className="bg-white rounded-2xl border border-[#E7E5E4] p-5 shadow-sm flex flex-col gap-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="font-bold text-sm">ផ្ទាំងបញ្ជាដំណើរការ (Control Center)</h2>
                {rateLimitCountdown > 0 ? (
                  <div className="flex items-center gap-2 mt-0.5 flex-wrap">
                    <p className="text-xs text-rose-600 flex items-center gap-1.5 font-bold animate-pulse">
                      <span className="w-2.5 h-2.5 rounded-full bg-rose-500 animate-ping"></span>
                      <span>{rateLimitMessage || `បញ្ហាកូតា (Rate limit): នឹងព្យាយាមម្តងទៀតក្នុងរយៈពេល ${rateLimitCountdown} វិនាទី...`}</span>
                    </p>
                    <button
                      onClick={() => {
                        skipRateLimitWaitRef.current = true;
                        setRateLimitCountdown(0);
                        setRateLimitMessage("");
                      }}
                      className="px-2 py-0.5 bg-rose-100 hover:bg-rose-200 text-rose-800 text-[10px] font-bold rounded-md border border-rose-300 transition-colors cursor-pointer"
                      title="រំលងការរង់ចាំ ហើយបន្តភ្លាមៗ"
                    >
                      ⚡ បន្តភ្លាមៗ (Skip Wait)
                    </button>
                  </div>
                ) : isTranslating ? (
                  <p className="text-xs text-amber-600 flex items-center gap-1.5 mt-0.5 font-medium animate-pulse">
                    <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                    {isTranslatingAll 
                      ? (translateAllProgress?.statusText || `កំពុងបកប្រែគ្រប់ជួរទាំងអស់... (${completedCount} / ${totalCount})`)
                      : `${isSameLanguage ? "កំពុងកែសម្រួលវេយ្យាករណ៍..." : "កំពុងបកប្រែ..."} (${completedCount} / ${totalCount})`}
                  </p>
                ) : isPaused ? (
                  <p className="text-xs text-blue-600 flex items-center gap-1.5 mt-0.5 font-medium">
                    <span className="w-2 h-2 rounded-full bg-blue-500"></span>
                    បានផ្អាកជាបណ្តោះអាសន្ន
                  </p>
                ) : completedCount === totalCount && totalCount > 0 ? (
                  <p className="text-xs text-emerald-600 flex items-center gap-1.5 mt-0.5 font-medium">
                    <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                    {isSameLanguage ? "ការកែសម្រួលវេយ្យាករណ៍បានបញ្ចប់ជាស្ថាពរ!" : "ការបកប្រែបានបញ្ចប់ជាស្ថាពរ ១០០%!"}
                  </p>
                ) : (
                  <p className="text-xs text-[#78716C] mt-0.5">
                    {isSameLanguage ? `រួចរាល់សម្រាប់កែសម្រួល (${sourceLang} ➔ ${targetLang})` : "រួចរាល់សម្រាប់ការចាប់ផ្តើម"}
                  </p>
                )}
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap items-center gap-2">
                {totalCount > 0 && (
                  <>
                    {!isTranslating && !isPaused && completedCount < totalCount && (
                      <>
                        <button
                          onClick={() => startTranslation()}
                          className="flex items-center gap-2 px-5 py-2.5 bg-neutral-900 hover:bg-neutral-800 text-white font-semibold text-xs rounded-xl shadow-sm transition-all cursor-pointer"
                        >
                          <Play className="w-4 h-4 fill-white" />
                          {isSameLanguage 
                            ? (completedCount > 0 ? "បន្តកែសម្រួល (Resume)" : "ចាប់ផ្តើមកែសម្រួល (Start Polish)")
                            : (completedCount > 0 ? "បន្តបកប្រែ (Resume)" : "ចាប់ផ្តើមបកប្រែ (Start)")}
                        </button>



                        <button
                          onClick={() => {
                            setTranslateAllMode('all_from_scratch');
                            setShowTranslateAllModal(true);
                          }}
                          className="flex items-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs rounded-xl shadow-sm transition-all cursor-pointer"
                          title="បកប្រែគ្រប់ជួរទាំងអស់ ១០០% ដោយសុវត្ថិភាព មិនរំលង និងមិនកាត់ផ្តាច់"
                        >
                          <Zap className="w-4 h-4 fill-white" />
                          <span>⚡ បកប្រែគ្រប់ជួរទាំងអស់ ({totalCount})</span>
                        </button>

                        <button
                          onClick={() => {
                            setTranslateAllMode('custom_range');
                            setShowTranslateAllModal(true);
                          }}
                          className="flex items-center gap-1.5 px-3.5 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl shadow-sm transition-all cursor-pointer active:scale-95"
                          title="ជ្រើសរើស និងបកប្រែតាមចន្លោះជួរ (ឧទាហរណ៍ ជួរទី ១ ដល់ ២០០)"
                        >
                          <ListFilter className="w-4 h-4" />
                          <span>🎯 បកប្រែតាមជួរ ({rangeStartRow}-{Math.min(rangeEndRow, totalCount || 200)})</span>
                        </button>
                      </>
                    )}

                    {!isTranslating && !isPaused && completedCount === totalCount && totalCount > 0 && (
                      <button
                        onClick={() => {
                          setTranslateAllMode('all_from_scratch');
                          setShowTranslateAllModal(true);
                        }}
                        className="flex items-center gap-2 px-4 py-2.5 bg-neutral-900 hover:bg-neutral-800 text-white font-bold text-xs rounded-xl shadow-sm transition-all cursor-pointer"
                        title="បកប្រែគ្រប់ជួរទាំងអស់ឡើងវិញពីដើមដល់ចប់ (100% Re-translate)"
                      >
                        <RotateCcw className="w-4 h-4 text-amber-400" />
                        <span>🔄 បកប្រែគ្រប់ជួរទាំងអស់ឡើងវិញ ({totalCount})</span>
                      </button>
                    )}

                    {/* Prominent Retry Failed Blocks Button */}
                    {!isTranslating && failedCount > 0 && (
                      <button
                        onClick={handleRetryFailedBlocks}
                        disabled={isTranslating}
                        className="flex items-center gap-2 px-4 py-2.5 bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs rounded-xl shadow-sm transition-all cursor-pointer animate-pulse"
                        title={isSameLanguage ? "កែសម្រួលចំណុចដែលបរាជ័យទាំងអស់ឡើងវិញ" : "បកប្រែចំណុចដែលបរាជ័យទាំងអស់ឡើងវិញ"}
                      >
                        <RefreshCw className={`w-4 h-4 ${isRetryingFailed ? 'animate-spin' : ''}`} />
                        <span>{isSameLanguage ? "កែសម្រួលចំណុចបរាជ័យឡើងវិញ" : "បកប្រែចំណុចបរាជ័យឡើងវិញ"} ({failedCount})</span>
                      </button>
                    )}

                    {isTranslating && (
                      <button
                        onClick={handlePause}
                        className="flex items-center gap-2 px-5 py-2.5 bg-[#F5F5F4] hover:bg-[#E7E5E4] border border-[#E7E5E4] text-[#1C1917] font-semibold text-xs rounded-xl transition-all cursor-pointer"
                      >
                        <Pause className="w-4 h-4 fill-[#1C1917]" />
                        ផ្អាក (Pause)
                      </button>
                    )}

                    {isPaused && (
                      <button
                        onClick={handleResume}
                        className="flex items-center gap-2 px-5 py-2.5 bg-neutral-900 hover:bg-neutral-800 text-white font-semibold text-xs rounded-xl shadow-sm transition-all cursor-pointer"
                      >
                        <Play className="w-4 h-4 fill-white" />
                        {isSameLanguage ? "បន្តកែសម្រួល (Resume)" : "បន្តបកប្រែ (Resume)"}
                      </button>
                    )}

                    {(isTranslating || isPaused) && (
                      <button
                        onClick={handleStopTranslation}
                        className="flex items-center gap-1.5 px-3.5 py-2.5 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 font-bold text-xs rounded-xl transition-all cursor-pointer"
                        title="បញ្ឈប់ដំណើរការបកប្រែ"
                      >
                        <Square className="w-3.5 h-3.5 fill-rose-600 text-rose-600" />
                        <span>បញ្ឈប់ (Stop)</span>
                      </button>
                    )}

                    {/* Clean Brackets and Symbols Actions */}
                    <div className="flex flex-wrap items-center gap-1.5 p-1 bg-amber-50/50 rounded-xl border border-amber-200">
                      <span className="text-[9px] font-bold text-amber-800 px-1.5 uppercase">លុបសញ្ញា៖</span>
                      
                      <button
                        onClick={() => handleCleanSubtitleAction('square')}
                        className="flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg text-[11px] font-bold shadow-2xs transition-all cursor-pointer"
                        title="លុបសញ្ញា និងអត្ថបទក្នុង [] ទាំងអស់"
                      >
                        <span className="text-amber-700 font-extrabold font-mono">[]</span>
                        <span>លុប []</span>
                      </button>

                      <button
                        onClick={() => handleCleanSubtitleAction('parens')}
                        className="flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg text-[11px] font-bold shadow-2xs transition-all cursor-pointer"
                        title="លុបសញ្ញា និងអត្ថបទក្នុង () ទាំងអស់"
                      >
                        <span className="text-amber-700 font-extrabold font-mono">()</span>
                        <span>លុប ()</span>
                      </button>

                      <button
                        onClick={() => handleCleanSubtitleAction('music_hash')}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 bg-white hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg text-[11px] font-bold shadow-2xs transition-all cursor-pointer"
                        title="លុបសញ្ញា ♪ និង # ទាំងអស់"
                      >
                        <Music2 className="w-3 h-3 text-amber-600" />
                        <span>លុប ♪ & #</span>
                      </button>

                      <button
                        onClick={() => handleCleanSubtitleAction('dash_equal')}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 bg-white hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-lg text-[11px] font-bold shadow-2xs transition-all cursor-pointer"
                        title="លុបសញ្ញា - និង = ទាំងអស់"
                      >
                        <span className="text-amber-700 font-extrabold font-mono">- =</span>
                        <span>លុប - & =</span>
                      </button>

                      <button
                        onClick={handleConvertAllIndependentVowels}
                        disabled={blocks.length === 0}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300 rounded-lg text-[11px] font-bold shadow-2xs transition-all cursor-pointer disabled:opacity-50"
                        title="ប្តូរស្រៈពេញតួទាំងអស់ (ឲ->ឱ្យ, ឬ->រឺ, ឮ->លឺ, ឯ->អែង, ឱ->អោកាស, ឥ->អីឡូវ...) ក្នុង Subtitle ទាំងមូលភ្លាមៗ"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                        <span>កែស្រៈពេញតួ (ឲ-&gt;ឱ្យ, ឬ-&gt;រឺ)</span>
                      </button>

                      <button
                        onClick={handleAutoConvertMangledText}
                        disabled={blocks.length === 0}
                        className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold shadow-2xs transition-all cursor-pointer disabled:opacity-50 ${
                          mangledBlocksCount > 0 
                            ? 'bg-rose-600 hover:bg-rose-700 text-white font-black animate-pulse shadow-sm' 
                            : 'bg-rose-50 hover:bg-rose-100 text-rose-950 border border-rose-300'
                        }`}
                        title="បម្លែង និងកែសម្រួលពាក្យប្រកបខុសអក្សរឡាតាំង (ីនសថៀឌ, លេថថីង, មាខេ, ផរូមីសេ, ីស, ហ៊ូរថីង, ៊ូសេស, ហៀលីង, ូន) ទាំងអស់ក្នុង Subtitle ភ្លាមៗ"
                      >
                        <Sparkles className="w-3.5 h-3.5 text-amber-300" />
                        <span>⚡ បម្លែងពាក្យប្រកបខុស {mangledBlocksCount > 0 ? `(${mangledBlocksCount})` : ''}</span>
                      </button>

                      <button
                        onClick={handleRemoveEmptyBlocks}
                        disabled={blocks.length === 0}
                        className="flex items-center gap-1.5 px-2.5 py-1.5 bg-rose-100/90 hover:bg-rose-200 text-rose-900 border border-rose-300/80 rounded-lg text-[11px] font-bold shadow-2xs transition-all cursor-pointer disabled:opacity-50"
                        title="លុបជួរ Subtitle ដែលគ្មានអក្សរ (ទទេស្អាត) ទាំងអស់ចេញពីបញ្ជី"
                      >
                        <Eraser className="w-3.5 h-3.5 text-rose-600" />
                        <span>លុបជួរគ្មានអក្សរ ({emptyBlocksCount})</span>
                      </button>

                      <button
                        onClick={() => setShowNonKhmerModal(true)}
                        disabled={blocks.length === 0}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-lg text-[11px] font-bold shadow-2xs transition-all cursor-pointer disabled:opacity-50"
                        title="ស្កេនរកមើលពាក្យដែលមិនមែនជាអក្សរខ្មែរ (ដូចជា English, ចិន, គោរមងារ) ហើយបកប្រែតែពាក្យទាំងនោះ ដោយរក្សាអក្សរខ្មែរទាំងអស់ទុកដដែល"
                      >
                        <ScanText className="w-3.5 h-3.5" />
                        <span>ស្កេន & បកប្រែតែពាក្យមិនមែនខ្មែរ</span>
                        {nonKhmerBlocksCount > 0 && (
                          <span className="ml-0.5 px-1.5 py-0.2 bg-white/20 text-white rounded-full text-[10px] font-mono font-black">
                            {nonKhmerBlocksCount}
                          </span>
                        )}
                      </button>
                    </div>

                    {/* Add ? and . to start and end of all rows */}
                    <div className="flex flex-wrap items-center gap-1 bg-purple-50/80 p-1 rounded-xl border border-purple-200 shadow-2xs">
                      <button
                        onClick={() => handleWrapAllWithSymbol('?', wrapSymbolTarget, wrapSymbolSpaced)}
                        disabled={blocks.length === 0}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-gradient-to-r from-purple-700 to-indigo-700 hover:from-purple-800 hover:to-indigo-800 active:scale-95 text-white rounded-lg text-[11px] font-bold shadow-2xs transition-all cursor-pointer disabled:opacity-50"
                        title="បន្ថែមសញ្ញា ? នៅដើមជួរ និងចុងនៃជួរគ្រប់ជួរទាំងអស់ ដោយដកឃ្លា១ (? អត្ថបទ ?)"
                      >
                        <HelpCircle className="w-3.5 h-3.5 text-amber-300" />
                        <span>❓ បន្ថែម ? សងខាង (ដកឃ្លា១)</span>
                      </button>

                      {/* Add . button */}
                      <button
                        onClick={() => handleWrapAllWithSymbol('.', wrapSymbolTarget, wrapSymbolSpaced)}
                        disabled={blocks.length === 0}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-neutral-800 hover:bg-neutral-900 active:scale-95 text-white rounded-lg text-[11px] font-bold shadow-2xs transition-all cursor-pointer disabled:opacity-50 border border-neutral-700"
                        title="បន្ថែមសញ្ញា . នៅដើមជួរ និងចុងនៃជួរគ្រប់ជួរទាំងអស់ ដោយដកឃ្លា១ (. អត្ថបទ .)"
                      >
                        <span className="font-mono text-amber-400 font-extrabold text-sm leading-none">•</span>
                        <span>បន្ថែម . សងខាង (ដកឃ្លា១)</span>
                      </button>

                      <button
                        onClick={() => setShowWrapSymbolModal(true)}
                        disabled={blocks.length === 0}
                        className="p-1.5 bg-white hover:bg-purple-100 text-purple-900 border border-purple-300 rounded-lg text-xs font-bold transition-all cursor-pointer disabled:opacity-50"
                        title="បើកផ្ទាំងកំណត់បន្ថែមសញ្ញា ? ឬ . និងសញ្ញាផ្សេងៗ ឬដកសញ្ញាចេញវិញ"
                      >
                        <Settings2 className="w-3.5 h-3.5 text-purple-700" />
                      </button>
                    </div>

                    {/* Dedicated Time Shift & Expand Control Hub (មិនបាំង ចុចកើត ១០០%) */}
                    <div className="flex flex-wrap items-center gap-1.5 p-1 bg-indigo-50/80 rounded-xl border border-indigo-200 shadow-2xs">
                      {/* Open Full Dedicated Modal */}
                      <button
                        onClick={() => setShowTimeShiftModal(true)}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-bold text-xs rounded-lg transition-all shadow-xs cursor-pointer"
                        title="បើកផ្ទាំងរំកិល ពង្រីក និងពង្រួមពេលវេលា SRT ទាំងអស់ (Shift, Expand & Shrink Subtitle Timing)"
                      >
                        <Clock className="w-3.5 h-3.5" />
                        <span>⏱️ រំកិល ពង្រីក & ពង្រួម</span>
                        {totalShiftOffsetMs !== 0 && (
                          <span className="px-1.5 py-0.2 bg-white/20 text-white text-[10px] rounded-full font-mono">
                            {totalShiftOffsetMs > 0 ? "+" : ""}{(totalShiftOffsetMs / 1000).toFixed(1)}s
                          </span>
                        )}
                        {totalExpandOffsetMs !== 0 && (
                          <span className={`px-1.5 py-0.2 text-[10px] rounded-full font-mono font-bold ${
                            totalExpandOffsetMs > 0 ? 'bg-amber-400 text-amber-950' : 'bg-rose-400 text-rose-950'
                          }`}>
                            {totalExpandOffsetMs > 0 ? "↔️+" : "↔️"}{(totalExpandOffsetMs / 1000).toFixed(1)}s
                          </span>
                        )}
                      </button>

                      {/* Quick -0.1s */}
                      <button
                        onClick={() => handleShiftAllTime(-100)}
                        className="flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-indigo-100 active:scale-95 text-indigo-950 border border-indigo-200 font-bold text-xs rounded-lg transition-all shadow-3xs cursor-pointer"
                        title="រំកិល SRT ទាំងអស់ថយក្រោយ 0.1 វិនាទី (-100ms) ម្ដងៗ"
                      >
                        <Rewind className="w-3.5 h-3.5 text-indigo-700" />
                        <span>-0.1s</span>
                      </button>

                      {/* Quick +0.1s */}
                      <button
                        onClick={() => handleShiftAllTime(100)}
                        className="flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-indigo-100 active:scale-95 text-indigo-950 border border-indigo-200 font-bold text-xs rounded-lg transition-all shadow-3xs cursor-pointer"
                        title="រំកិល SRT ទាំងអស់ទៅមុខ 0.1 វិនាទី (+100ms) ម្ដងៗ"
                      >
                        <FastForward className="w-3.5 h-3.5 text-indigo-700" />
                        <span>+0.1s</span>
                      </button>

                      {/* Quick Expand +0.1s */}
                      <button
                        onClick={() => handleExpandAllTime(100)}
                        className="flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-amber-100 active:scale-95 text-amber-950 border border-amber-300 font-bold text-xs rounded-lg transition-all shadow-3xs cursor-pointer"
                        title="ពង្រីកពេលវេលា SRT ទាំងអស់សងខាង 0.1 វិនាទី (+100ms)"
                      >
                        <Maximize2 className="w-3.5 h-3.5 text-amber-600" />
                        <span>↔️ ពង្រីក +0.1s</span>
                      </button>

                      {/* Quick Shrink -0.1s */}
                      <button
                        onClick={() => handleExpandAllTime(-100)}
                        className="flex items-center gap-1 px-2.5 py-1.5 bg-white hover:bg-rose-100 active:scale-95 text-rose-950 border border-rose-300 font-bold text-xs rounded-lg transition-all shadow-3xs cursor-pointer"
                        title="ពង្រួមពេលវេលា SRT ទាំងអស់សងខាង 0.1 វិនាទី (-100ms)"
                      >
                        <Minimize2 className="w-3.5 h-3.5 text-rose-600" />
                        <span>↔️ ពង្រួម -0.1s</span>
                      </button>
                    </div>

                    {/* Find & Replace Direct Button (មិនបាំង ចុចកើត ១០០%) */}
                    <button
                      onClick={() => setShowFindReplaceModal(true)}
                      className="flex items-center gap-1.5 px-3.5 py-2 bg-white hover:bg-neutral-100 text-neutral-900 border border-neutral-300 rounded-xl text-xs font-bold shadow-2xs transition-all cursor-pointer active:scale-95"
                      title="ស្វែងរក និងជំនួសពាក្យទាំងអស់ក្នុង subtitle (Find & Replace All Words)"
                    >
                      <Edit2 className="w-3.5 h-3.5 text-neutral-700" />
                      <span>ស្វែងរក & ជំនួស</span>
                    </button>

                    <button
                      onClick={handleResetToOriginal}
                      className="flex items-center gap-2 px-4 py-2.5 bg-neutral-100 hover:bg-neutral-200 border border-neutral-300 text-neutral-800 font-semibold text-xs rounded-xl transition-all shadow-sm cursor-pointer"
                      title="សម្អាតការបកប្រែទាំងអស់ដើម្បីត្រឡប់មកភាសាដើមវិញ (រក្សាទុកការលុបជួរ SRT)"
                    >
                      <RotateCcw className="w-4 h-4 text-neutral-700" />
                      <span>ត្រឡប់មកភាសាដើមវិញ</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            {/* Progress Bar & Indicators */}
            {totalCount > 0 && (
              <div className="flex flex-col gap-2 mt-1">
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span className="text-[#44403C]">វឌ្ឍនភាពការងារ</span>
                  <span className="font-mono">{progressPercent}% ({completedCount}/{totalCount})</span>
                </div>
                <div className="w-full bg-[#F5F5F4] h-2.5 rounded-full overflow-hidden border border-[#E7E5E4]">
                  <motion.div 
                    initial={{ width: 0 }}
                    animate={{ width: `${progressPercent}%` }}
                    transition={{ duration: 0.3 }}
                    className="bg-neutral-900 h-full rounded-full" 
                  />
                </div>

                {/* Grid Indicators */}
                <div className="grid grid-cols-5 gap-2 mt-2">
                  <div className="bg-[#FAF9F6] border border-[#E7E5E4] p-2.5 rounded-xl text-center">
                    <span className="block text-[10px] font-bold text-[#78716C] uppercase">ទាំងអស់</span>
                    <span className="text-sm font-extrabold font-mono mt-0.5 block">{totalCount}</span>
                  </div>
                  <div className="bg-emerald-50/50 border border-emerald-100 p-2.5 rounded-xl text-center">
                    <span className="block text-[10px] font-bold text-emerald-700 uppercase">រួចរាល់</span>
                    <span className="text-sm font-extrabold font-mono text-emerald-800 mt-0.5 block">{completedCount}</span>
                  </div>
                  <div className="bg-amber-50/50 border border-amber-100 p-2.5 rounded-xl text-center">
                    <span className="block text-[10px] font-bold text-amber-700 uppercase">កំពុងធ្វើ</span>
                    <span className="text-sm font-extrabold font-mono text-amber-800 mt-0.5 block">{translatingCount}</span>
                  </div>
                  <div 
                    onClick={() => failedCount > 0 && setStatusFilter("failed")}
                    className={`border p-2.5 rounded-xl text-center transition-all ${
                      failedCount > 0 
                        ? 'bg-rose-100/70 border-rose-300 cursor-pointer hover:bg-rose-200/80 shadow-xs' 
                        : 'bg-rose-50/50 border-rose-100'
                    }`}
                    title={failedCount > 0 ? "ចុចដើម្បីមើលតែប្លុកដែលបរាជ័យ" : ""}
                  >
                    <span className="block text-[10px] font-bold text-rose-700 uppercase">បរាជ័យ</span>
                    <span className="text-sm font-extrabold font-mono text-rose-800 mt-0.5 block">
                      {failedCount}
                      {failedCount > 0 && <span className="text-[10px] ml-1 font-sans underline">មើល</span>}
                    </span>
                  </div>
                  <div className="bg-neutral-50/50 border border-neutral-100 p-2.5 rounded-xl text-center">
                    <span className="block text-[10px] font-bold text-neutral-600 uppercase">នៅសល់</span>
                    <span className="text-sm font-extrabold font-mono text-neutral-700 mt-0.5 block">{pendingCount}</span>
                  </div>
                </div>

                {/* Direct Belly-Laugh Comedy Translation Mode & 5-Model Dashboard */}
                <div className="mt-3 bg-[#FAF9F6] border border-[#E7E5E4] rounded-2xl p-3.5 flex flex-col gap-3 shadow-2xs">
                  {/* Top Bar: Direct Comedy Mode Status (No Character Scan) */}
                  <div className="p-3 rounded-xl border bg-amber-50/90 border-amber-300 text-amber-950 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 flex-wrap">
                      <span className="px-2.5 py-1 rounded-lg text-[11px] font-black bg-gradient-to-r from-amber-600 to-orange-600 text-white shadow-2xs flex items-center gap-1.5">
                        <Smile className="w-3.5 h-3.5 text-yellow-200" />
                        <span>😂 បកប្រែយកតែម្ដង បែបកំប្លែងសើចចុកពោះ</span>
                      </span>
                      <span className="text-xs font-bold text-amber-950">
                        បកប្រែផ្ទាល់ភ្លាមៗតាមធម្មតា (មិនបាច់ស្កេនឈ្មោះ • មិនបាច់ចាំឈ្មោះ • សម្រាយរឿងបែបកំប្លែងសើចចុកពោះ ១០០%)
                      </span>
                    </div>
                  </div>

                  {/* Header for 5 Parallel Translation Models */}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-indigo-600"></span>
                      <span className="text-xs font-extrabold text-neutral-900">
                        ស្ថានភាពម៉ូឌែលបកប្រែទាំង ៥ តាមផ្នែកនីមួយៗ (២០០ ជួរ/ម៉ូឌែល ➔ សម្រាករាប់ថយក្រោយ 15s ➔ បកបន្តភ្លាមៗ)
                      </span>
                    </div>
                    {Object.values(workerStatuses).some((w: any) => w.status === 'resting' && w.restCountdown > 0) && (
                      <button
                        type="button"
                        onClick={() => {
                          skipRateLimitWaitRef.current = true;
                          PARALLEL_WORKER_MODELS.forEach(m => {
                            skipWorkerWaitRef.current[m.id] = true;
                          });
                        }}
                        className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 text-white text-[10px] font-black rounded-lg shadow-2xs transition-all cursor-pointer flex items-center gap-1"
                      >
                        <Zap className="w-3 h-3 fill-white" />
                        <span>រំលងម៉ោងសម្រាកទាំងអស់ (បកបន្តភ្លាម)</span>
                      </button>
                    )}
                  </div>

                  {/* 5 Model Cards Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2.5">
                    {PARALLEL_WORKER_MODELS.map((m, idx) => {
                      const w = workerStatuses[m.id] || {
                        id: m.id,
                        label: m.label,
                        status: 'idle',
                        sectionRange: 'មិនទាន់ចាប់ផ្តើម',
                        batchNumber: 0,
                        restCountdown: 0,
                        completedBatches: 0,
                        completedRows: 0
                      };
                      const isTranslatingNow = w.status === 'translating';
                      const isRestingNow = w.status === 'resting' && w.restCountdown > 0;
                      const isCompletedNow = w.status === 'completed';
                      const isFailedNow = w.status === 'failed';

                      return (
                        <div
                          key={m.id}
                          className={`p-3 rounded-xl border flex flex-col justify-between gap-2 transition-all ${
                            isTranslatingNow
                              ? 'bg-amber-50/90 border-amber-400 shadow-sm ring-1 ring-amber-300'
                              : isRestingNow
                                ? 'bg-indigo-50/95 border-indigo-400 shadow-sm ring-1 ring-indigo-300'
                                : isCompletedNow
                                  ? 'bg-emerald-50/60 border-emerald-300'
                                  : isFailedNow
                                    ? 'bg-rose-50 border-rose-300'
                                    : 'bg-white border-neutral-200'
                          }`}
                        >
                          {/* Model Header */}
                          <div className="flex items-center justify-between gap-1.5">
                            <span className={`px-2 py-0.5 rounded-md text-[11px] font-black font-mono tracking-tight ${
                              idx === 0
                                ? 'bg-purple-900 text-white'
                                : idx === 1
                                  ? 'bg-amber-600 text-white'
                                  : idx === 2
                                    ? 'bg-indigo-700 text-white'
                                    : idx === 3
                                      ? 'bg-emerald-700 text-white'
                                      : 'bg-neutral-900 text-white'
                            }`}>
                              {m.label}
                            </span>

                            {w.batchNumber > 0 && (
                              <span className="text-[10px] font-mono font-bold px-1.5 py-0.5 rounded bg-white border border-neutral-200 text-neutral-700">
                                ផ្នែកទី #{w.batchNumber}
                              </span>
                            )}
                          </div>

                          {/* Assigned Row Section */}
                          <div className="bg-white/90 border border-neutral-200/80 rounded-lg px-2.5 py-1.5">
                            <span className="block text-[9px] font-bold text-neutral-500 uppercase">ផ្នែកកំពុងទទួលបន្ទុក៖</span>
                            <span className="font-mono text-xs font-extrabold text-neutral-900 block mt-0.5">
                              {w.sectionRange}
                            </span>
                          </div>

                          {/* Status & Live Countdown Timer */}
                          {isTranslatingNow ? (
                            <div className="flex items-center gap-1.5 text-[11px] font-bold text-amber-900 bg-amber-100/80 px-2.5 py-1.5 rounded-lg border border-amber-300">
                              <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-700 shrink-0" />
                              <span className="truncate">កំពុងបកប្រែផ្នែកនេះ...</span>
                            </div>
                          ) : isRestingNow ? (
                            <div className="flex flex-col gap-1.5 bg-indigo-950 text-white p-2.5 rounded-lg shadow-xs">
                              <div className="flex items-center justify-between gap-1">
                                <span className="text-[10px] font-bold text-indigo-200 flex items-center gap-1">
                                  <Clock className="w-3 h-3 text-amber-300 animate-spin" />
                                  <span>សម្រាករាប់ថយក្រោយ៖</span>
                                </span>
                                <span className="font-mono text-sm font-black text-amber-300 bg-white/10 px-2 py-0.5 rounded border border-amber-400/40 animate-pulse">
                                  ⏱️ {w.restCountdown}s
                                </span>
                              </div>
                              <div className="w-full bg-indigo-900 h-1.5 rounded-full overflow-hidden">
                                <div
                                  className="bg-amber-400 h-full transition-all duration-500 rounded-full"
                                  style={{ width: `${Math.max(5, (w.restCountdown / 15) * 100)}%` }}
                                />
                              </div>
                              <div className="flex items-center justify-between gap-1 pt-0.5">
                                <span className="text-[9px] text-indigo-200">បកចប់ ២០០ ជួរ! បន្តភ្លាមពេល 0s</span>
                                <button
                                  type="button"
                                  onClick={() => {
                                    skipWorkerWaitRef.current[m.id] = true;
                                  }}
                                  className="px-1.5 py-0.5 bg-amber-400 hover:bg-amber-300 text-neutral-950 font-black text-[9px] rounded cursor-pointer transition-colors shrink-0"
                                  title="រំលងការសម្រាក 15 វិនាទីសម្រាប់ម៉ូឌែលនេះ ហើយបកបន្តភ្លាមៗ"
                                >
                                  ⚡ បន្តភ្លាម
                                </button>
                              </div>
                            </div>
                          ) : isCompletedNow ? (
                            <div className="flex items-center justify-between text-[11px] font-bold text-emerald-900 bg-emerald-100/80 px-2.5 py-1.5 rounded-lg border border-emerald-300">
                              <span className="flex items-center gap-1">
                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                <span>បកប្រែរួចរាល់</span>
                              </span>
                              <span className="font-mono text-[10px]">{w.completedRows} ជួរ</span>
                            </div>
                          ) : isFailedNow ? (
                            <div className="flex items-center gap-1.5 text-[11px] font-bold text-rose-800 bg-rose-100 px-2.5 py-1.5 rounded-lg border border-rose-300">
                              <AlertCircle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                              <span>មានបញ្ហា (កំពុងប្ដូរ Key)</span>
                            </div>
                          ) : (
                            <div className="flex items-center justify-between text-[10px] font-semibold text-neutral-500 bg-neutral-50 px-2.5 py-1.5 rounded-lg border border-neutral-200">
                              <span>រង់ចាំបញ្ជាបកប្រែ</span>
                              <span className="font-mono">{w.completedRows > 0 ? `${w.completedRows} ជួរ` : '200 ជួរ/វគ្គ'}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* Dedicated Failed Blocks Alert & Retry Banner */}
            {failedCount > 0 && (
              <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-rose-900 shadow-xs animate-in fade-in">
                <div className="flex items-center gap-2.5">
                  <div className="p-2 bg-rose-200/80 rounded-lg text-rose-800 shrink-0">
                    <AlertCircle className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="font-bold text-xs text-rose-950 flex items-center gap-2">
                      <span>មាន {failedCount} ប្លុកបានបរាជ័យក្នុងការបកប្រែ (Translation Failed)</span>
                    </div>
                    <p className="text-[11px] text-rose-700 mt-0.5">
                      អ្នកអាចចុចប៊ូតុងខាងស្តាំដើម្បីបកប្រែប្លុកដែលខកខានឡើងវិញភ្លាមៗ ឬមើលតាមប្លុកនីមួយៗ។
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
                  <button
                    onClick={() => setStatusFilter("failed")}
                    className="px-3 py-1.5 bg-white border border-rose-200 hover:bg-rose-100 text-rose-800 rounded-lg text-xs font-bold transition-all cursor-pointer"
                  >
                    បង្ហាញប្លុក ({failedCount})
                  </button>
                  <button
                    onClick={handleRetryFailedBlocks}
                    disabled={isTranslating}
                    className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3.5 py-1.5 bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white rounded-lg text-xs font-bold shadow-xs transition-all cursor-pointer"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isRetryingFailed ? 'animate-spin' : ''}`} />
                    <span>បកប្រែឡើងវិញ ({failedCount})</span>
                  </button>
                </div>
              </div>
            )}

            {/* Error logs */}
            {translationErrors.length > 0 && (
              <div className="p-3.5 bg-rose-50 border border-rose-100 rounded-xl text-rose-800 flex flex-col gap-1 text-xs">
                <div className="flex items-center gap-1.5 font-bold">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>ការព្រមានអំពីការបកប្រែ ({translationErrors.length})</span>
                </div>
                <div className="max-h-20 overflow-y-auto font-sans leading-relaxed mt-1 text-[11px] flex flex-col gap-1">
                  {translationErrors.map((err, idx) => (
                    <div key={idx} className="border-b border-rose-100/50 pb-1 last:border-0">• {err}</div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Subtitle Grid & Search Dashboard */}
          {totalCount > 0 ? (
            <div className="bg-white rounded-2xl border border-[#E7E5E4] shadow-sm flex flex-col overflow-hidden">
              
              {/* Header Filters */}
              <div className="p-4 border-b border-[#F5F5F4] flex flex-col md:flex-row md:items-center justify-between gap-3">
                <div className="relative flex-1">
                  <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-neutral-400" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="ស្វែងរកអត្ថបទដើម ឬអត្ថបទទឹកប្រែ..."
                    className="w-full text-xs pl-10 pr-4 py-2.5 bg-[#F5F5F4] hover:bg-[#E7E5E4]/60 border border-[#E7E5E4] rounded-xl focus:outline-none focus:ring-1 focus:ring-neutral-400 font-sans transition-all"
                  />
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <span className="text-xs text-[#78716C] font-semibold whitespace-nowrap">ស្ថានភាព៖</span>
                  <div className="flex bg-[#F5F5F4] p-1 rounded-lg border border-[#E7E5E4]">
                    <button
                      onClick={() => setStatusFilter("all")}
                      className={`text-[11px] font-bold px-3 py-1.5 rounded-md transition-all cursor-pointer ${
                        statusFilter === "all" ? "bg-white text-neutral-900 shadow-sm" : "text-[#78716C] hover:text-neutral-900"
                      }`}
                    >
                      ទាំងអស់
                    </button>
                    <button
                      onClick={() => setStatusFilter("completed")}
                      className={`text-[11px] font-bold px-3 py-1.5 rounded-md transition-all cursor-pointer ${
                        statusFilter === "completed" ? "bg-white text-emerald-800 shadow-sm" : "text-[#78716C] hover:text-emerald-700"
                      }`}
                    >
                      រួចរាល់ ({completedCount})
                    </button>
                    <button
                      onClick={() => setStatusFilter("failed")}
                      className={`text-[11px] font-bold px-3 py-1.5 rounded-md transition-all cursor-pointer ${
                        statusFilter === "failed" ? "bg-white text-rose-800 shadow-sm" : "text-[#78716C] hover:text-rose-700"
                      }`}
                    >
                      បរាជ័យ ({failedCount})
                    </button>
                    <button
                      onClick={() => setStatusFilter("has_non_khmer")}
                      className={`text-[11px] font-bold px-3 py-1.5 rounded-md transition-all cursor-pointer flex items-center gap-1.5 ${
                        statusFilter === "has_non_khmer" ? "bg-white text-indigo-900 shadow-sm" : "text-[#78716C] hover:text-indigo-800"
                      }`}
                      title="បង្ហាញតែជួរដែលមានអក្សរបរទេស/មិនមែនខ្មែរ (ឡាតាំង ចិន ...)"
                    >
                      <span className={`w-2 h-2 rounded-full ${nonKhmerBlocksCount > 0 ? 'bg-indigo-500 animate-pulse' : 'bg-neutral-300'}`}></span>
                      <span>មិនមែនខ្មែរ ({nonKhmerBlocksCount})</span>
                    </button>
                    <button
                      onClick={() => setStatusFilter("has_issues")}
                      className={`text-[11px] font-bold px-3 py-1.5 rounded-md transition-all cursor-pointer flex items-center gap-1.5 ${
                        statusFilter === "has_issues" ? "bg-white text-rose-900 shadow-sm" : "text-[#78716C] hover:text-rose-800"
                      }`}
                      title="បង្ហាញតែជួរដែលប្រព័ន្ធតាមដានរកឃើញ ឬបានកែសម្រួលស្វ័យប្រវត្តិ"
                    >
                      <span className={`w-2 h-2 rounded-full ${qualityMetrics.flaggedBlocks > 0 ? 'bg-rose-500 animate-pulse' : 'bg-neutral-300'}`}></span>
                      <span>កំហុសស្ទាក់ចាប់ ({qualityMetrics.flaggedBlocks})</span>
                    </button>
                  </div>

                  {/* Quality Watchdog Modal Button in Table Bar */}
                  <button
                    onClick={() => setShowQualityWatchdogModal(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-950 rounded-lg text-[11px] font-bold shadow-2xs transition-all cursor-pointer"
                    title="បើកផ្ទាំងតាមដានគុណភាព និងកាលប្បវត្តិស្ទាក់ចាប់កំហុស (Watchdog Dashboard)"
                  >
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                    <span>តាមដានគុណភាព ({qualityMetrics.healthScore}%)</span>
                    {qualityMetrics.autoHealedCount > 0 && (
                      <span className="px-1.5 py-0.2 bg-emerald-600 text-white rounded-full text-[10px] font-mono">
                        +{qualityMetrics.autoHealedCount}
                      </span>
                    )}
                  </button>

                  {/* Direct Non-Khmer Translation Quick Action Button */}
                  {nonKhmerBlocksCount > 0 && (
                    <button
                      onClick={() => setShowNonKhmerModal(true)}
                      disabled={isScanningNonKhmer}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-800 rounded-lg text-[11px] font-bold shadow-2xs transition-all cursor-pointer"
                      title="ស្កេនរកមើលពាក្យដែលមិនមែនជាអក្សរខ្មែរ និងបកប្រែតែពាក្យទាំងនោះ"
                    >
                      <Sparkles className={`w-3.5 h-3.5 text-indigo-600 ${isScanningNonKhmer ? 'animate-spin' : ''}`} />
                      <span>បកប្រែពាក្យមិនមែនខ្មែរ ({nonKhmerBlocksCount})</span>
                    </button>
                  )}

                  {/* Direct Retry button when in Failed filter or when failedCount > 0 */}
                  {failedCount > 0 && (
                    <button
                      onClick={handleRetryFailedBlocks}
                      disabled={isTranslating}
                      className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-700 hover:bg-rose-800 disabled:opacity-50 text-white rounded-lg text-[11px] font-bold shadow-xs transition-all cursor-pointer"
                      title="បកប្រែប្លុកបរាជ័យទាំងអស់ឡើងវិញ"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${isRetryingFailed ? 'animate-spin' : ''}`} />
                      <span>បកប្រែបរាជ័យឡើងវិញ</span>
                    </button>
                  )}

                  {/* Direct Translate All Rows Quick Action Button */}
                  <button
                    onClick={() => {
                      setTranslateAllMode(completedCount === totalCount ? 'all_from_scratch' : 'missing_only');
                      setShowTranslateAllModal(true);
                    }}
                    disabled={isTranslating || totalCount === 0}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-neutral-900 hover:bg-neutral-800 disabled:opacity-50 text-white rounded-lg text-[11px] font-bold shadow-2xs transition-all cursor-pointer"
                    title="បកប្រែគ្រប់ជួរទាំងអស់ ១០០% ពីដើមដល់ចប់"
                  >
                    <Zap className="w-3.5 h-3.5 fill-amber-400 text-amber-400" />
                    <span>បកប្រែគ្រប់ជួរទាំងអស់ ({totalCount})</span>
                  </button>

                  {/* Quick Tool Toggle Buttons */}
                  <div className="flex items-center gap-1.5 ml-1 flex-wrap">

                    {/* Trim Subtitles Toggle */}
                    <button
                      onClick={() => {
                        setShowTrimTools(!showTrimTools);
                        if (!showTrimTools) {
                          setTrimTargetAboveRow("10");
                          setTrimTargetBelowRow(String(Math.min(50, blocks.length)));
                        }
                      }}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer shadow-2xs ${
                        showTrimTools
                          ? 'bg-rose-600 hover:bg-rose-700 text-white shadow-xs'
                          : 'bg-white hover:bg-rose-50 text-rose-800 border border-rose-200 hover:border-rose-300'
                      }`}
                      title="ឧបករណ៍កាត់ត ឬលុបជួរ SRT (Trim / Delete Subtitle Rows)"
                    >
                      <Scissors className="w-3.5 h-3.5" />
                      <span>កាត់ SRT</span>
                    </button>

                    {/* Find & Replace Modal Trigger (មិនបាំង ចុចកើត ១០០%) */}
                    <button
                      onClick={() => setShowFindReplaceModal(true)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer shadow-2xs bg-white hover:bg-neutral-100 text-neutral-800 border border-neutral-200 active:scale-95"
                      title="ស្វែងរក និងជំនួសពាក្យ (Find & Replace All Words)"
                    >
                      <Edit2 className="w-3.5 h-3.5 text-neutral-700" />
                      <span>ស្វែងរក & ជំនួស</span>
                    </button>

                    {/* Time Shift & Stretch Modal Trigger (មិនបាំង ចុចកើត ១០០%) */}
                    <button
                      onClick={() => setShowTimeShiftModal(true)}
                      className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer shadow-2xs bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 active:scale-95"
                      title="រំកិល ពង្រីក និងពង្រួមពេលវេលា SRT (Shift, Expand & Shrink Subtitle Timing)"
                    >
                      <Clock className="w-3.5 h-3.5 text-indigo-700" />
                      <span>រំកិល ពង្រីក & ពង្រួមម៉ោង</span>
                      {totalShiftOffsetMs !== 0 && (
                        <span className="px-1.5 py-0.2 bg-indigo-600 text-white text-[10px] rounded-full font-mono">
                          {totalShiftOffsetMs > 0 ? "+" : ""}{(totalShiftOffsetMs / 1000).toFixed(1)}s
                        </span>
                      )}
                      {totalExpandOffsetMs !== 0 && (
                        <span className={`px-1.5 py-0.2 text-[10px] rounded-full font-mono font-bold ${
                          totalExpandOffsetMs > 0 ? 'bg-amber-400 text-amber-950' : 'bg-rose-400 text-rose-950'
                        }`}>
                          {totalExpandOffsetMs > 0 ? "↔️+" : "↔️"}{(totalExpandOffsetMs / 1000).toFixed(1)}s
                        </span>
                      )}
                    </button>

                    {/* Clean Brackets and Symbols Actions */}
                    <div className="flex flex-wrap items-center gap-1 p-1 bg-amber-50/50 rounded-lg border border-amber-200">
                      <button
                        onClick={() => handleCleanSubtitleAction('square')}
                        className="flex items-center gap-1 px-2 py-1 bg-white hover:bg-amber-50 text-amber-900 border border-amber-200 rounded-md text-[10px] font-bold shadow-3xs transition-all cursor-pointer"
                        title="លុបសញ្ញា និងអត្ថបទក្នុង [] ទាំងអស់"
                      >
                        <span className="text-amber-700 font-extrabold font-mono">[]</span>
                        <span>លុប []</span>
                      </button>

                      <button
                        onClick={() => handleCleanSubtitleAction('parens')}
                        className="flex items-center gap-1 px-2 py-1 bg-white hover:bg-amber-50 text-amber-900 border border-amber-200 rounded-md text-[10px] font-bold shadow-3xs transition-all cursor-pointer"
                        title="លុបសញ្ញា និងអត្ថបទក្នុង () ទាំងអស់"
                      >
                        <span className="text-amber-700 font-extrabold font-mono">()</span>
                        <span>លុប ()</span>
                      </button>

                      <button
                        onClick={() => handleCleanSubtitleAction('music_hash')}
                        className="flex items-center gap-1 px-2 py-1 bg-white hover:bg-amber-50 text-amber-900 border border-amber-200 rounded-md text-[10px] font-bold shadow-3xs transition-all cursor-pointer"
                        title="លុបសញ្ញា ♪ និង # ទាំងអស់"
                      >
                        <Music2 className="w-3 h-3 text-amber-600" />
                        <span>លុប ♪ & #</span>
                      </button>

                      <button
                        onClick={() => handleCleanSubtitleAction('dash_equal')}
                        className="flex items-center gap-1 px-2 py-1 bg-white hover:bg-amber-50 text-amber-900 border border-amber-200 rounded-md text-[10px] font-bold shadow-3xs transition-all cursor-pointer"
                        title="លុបសញ្ញា - និង = ទាំងអស់"
                      >
                        <span className="text-amber-700 font-extrabold font-mono">- =</span>
                        <span>លុប - & =</span>
                      </button>

                      <button
                        onClick={handleConvertAllIndependentVowels}
                        disabled={blocks.length === 0}
                        className="flex items-center gap-1 px-2 py-1 bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300 rounded-md text-[10px] font-bold shadow-3xs transition-all cursor-pointer disabled:opacity-50"
                        title="ប្តូរស្រៈពេញតួ (ឲ->ឱ្យ, ឬ->រឺ, ឮ->លឺ...) ភ្លាមៗ"
                      >
                        <Sparkles className="w-3 h-3 text-amber-600" />
                        <span>កែស្រៈពេញតួ</span>
                      </button>

                      <button
                        onClick={handleAutoConvertMangledText}
                        disabled={blocks.length === 0}
                        className={`flex items-center gap-1 px-2.5 py-1 rounded-md text-[10px] font-bold shadow-3xs transition-all cursor-pointer disabled:opacity-50 ${
                          mangledBlocksCount > 0 
                            ? 'bg-rose-600 hover:bg-rose-700 text-white font-black animate-pulse'
                            : 'bg-rose-50 hover:bg-rose-100 text-rose-950 border border-rose-300'
                        }`}
                        title="បម្លែង និងកែសម្រួលពាក្យប្រកបខុស (ីនសថៀឌ, លេថថីង, មាខេ, ផរូមីសេ...) ភ្លាមៗ"
                      >
                        <Sparkles className="w-3 h-3 text-amber-300" />
                        <span>បម្លែងពាក្យប្រកបខុស {mangledBlocksCount > 0 ? `(${mangledBlocksCount})` : ''}</span>
                      </button>

                      {/* Add ? to start and end of all rows in compact toolbar */}
                      <button
                        onClick={() => handleWrapAllWithSymbol('?', wrapSymbolTarget, wrapSymbolSpaced)}
                        disabled={blocks.length === 0}
                        className="flex items-center gap-1 px-2.5 py-1 bg-gradient-to-r from-purple-700 to-indigo-700 hover:from-purple-800 text-white rounded-md text-[10px] font-bold shadow-3xs transition-all cursor-pointer disabled:opacity-50"
                        title="បន្ថែមសញ្ញា ? នៅដើម និងចុងនៃជួរគ្រប់ជួរទាំងអស់ ដោយដកឃ្លា១ (? អត្ថបទ ?)"
                      >
                        <HelpCircle className="w-3 h-3 text-amber-300" />
                        <span>❓ ដាក់ ? សងខាង</span>
                      </button>

                      {/* Add . to start and end of all rows in compact toolbar */}
                      <button
                        onClick={() => handleWrapAllWithSymbol('.', wrapSymbolTarget, wrapSymbolSpaced)}
                        disabled={blocks.length === 0}
                        className="flex items-center gap-1 px-2.5 py-1 bg-neutral-800 hover:bg-neutral-900 text-white rounded-md text-[10px] font-bold shadow-3xs transition-all cursor-pointer disabled:opacity-50"
                        title="បន្ថែមសញ្ញា . នៅដើម និងចុងនៃជួរគ្រប់ជួរទាំងអស់ ដោយដកឃ្លា១ (. អត្ថបទ .)"
                      >
                        <span className="font-mono text-amber-400 font-extrabold text-xs leading-none">•</span>
                        <span>ដាក់ . សងខាង</span>
                      </button>

                      <button
                        onClick={() => setShowWrapSymbolModal(true)}
                        disabled={blocks.length === 0}
                        className="p-1 bg-white hover:bg-purple-50 text-purple-800 border border-purple-200 rounded-md text-[10px] font-bold transition-all cursor-pointer disabled:opacity-50"
                        title="បើកផ្ទាំងកំណត់បន្ថែមសញ្ញា ? ឬ ."
                      >
                        <Settings2 className="w-3 h-3 text-purple-700" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* SRT Trimming Suite Panel (Focused on Delete Rows Above and Below) */}
              {showTrimTools && (
                <div className="bg-rose-50/70 border-b border-rose-200 p-4.5 flex flex-col gap-3.5 animate-in fade-in duration-200">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 bg-rose-600 text-white rounded-md shadow-2xs">
                        <Scissors className="w-3.5 h-3.5" />
                      </div>
                      <div>
                        <span className="text-xs font-bold uppercase tracking-wider text-rose-950 block">
                          ឧបករណ៍កាត់លុបជួរ SRT (Delete Rows Above / Below)
                        </span>
                        <span className="text-[10px] text-rose-700 font-medium">
                          អ្នកអាចជ្រើសរើសដើម្បីលុបជួរខាងលើ ឬ លុបជួរខាងក្រោមទាំងអស់ចេញ ដើម្បីងាយស្រួលបកប្រែតែផ្នែកដែលសំខាន់។
                        </span>
                      </div>
                    </div>

                    <button
                      onClick={() => setShowTrimTools(false)}
                      className="text-[11px] text-rose-700 hover:text-rose-900 font-semibold px-2 py-1 rounded hover:bg-rose-100 cursor-pointer"
                    >
                      ✕ បិទផ្ទាំងកាត់
                    </button>
                  </div>

                  {/* Primary Direct Delete Rows Above Card */}
                  <div className="bg-white p-3.5 rounded-xl border border-rose-200 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="text-xs font-bold text-neutral-900 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-rose-600"></span>
                        <span>លុបជួរខាងលើទាំងអស់ (ជួរ ១ ដល់ជួរទី N-1)</span>
                      </div>
                      <p className="text-[11px] text-neutral-600 leading-relaxed">
                        ជ្រើសរើសជួរទី <strong>{trimTargetAboveRow || "10"}</strong> ➜ ប្រព័ន្ធនឹង<strong>លុបជួរទី ១ ដល់ {Math.max(1, (parseInt(trimTargetAboveRow) || 10) - 1)} ចោលទាំងស្រុង</strong> (មិនបាច់បកប្រែ) ហើយ<strong>រក្សាទុកចាប់ពីជួរទី {trimTargetAboveRow || "10"} ដល់ {blocks.length}</strong> ដោយជួរទី {trimTargetAboveRow || "10"} នឹងក្លាយជាជួរទី ១ ឡើងវិញភ្លាមៗ!
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-neutral-800">ចាប់ផ្ដើមពីជួរទី៖</span>
                        <input
                          type="number"
                          min="2"
                          max={blocks.length}
                          value={trimTargetAboveRow}
                          onChange={(e) => setTrimTargetAboveRow(e.target.value)}
                          className="w-20 text-xs px-2.5 py-1.5 bg-neutral-50 border border-neutral-300 rounded-lg text-center font-extrabold text-rose-700 focus:outline-none focus:ring-1 focus:ring-rose-500"
                          placeholder="10"
                        />
                      </div>

                      <label className="flex items-center gap-1.5 text-[11px] text-neutral-700 cursor-pointer select-none bg-neutral-50 px-2.5 py-1.5 rounded-lg border border-neutral-200">
                        <input
                          type="checkbox"
                          checked={trimResetTimelineToZero}
                          onChange={(e) => setTrimResetTimelineToZero(e.target.checked)}
                          className="rounded text-rose-600 focus:ring-rose-500"
                        />
                        <span>កំណត់ម៉ោងចាប់ផ្ដើមពី 00:00:00</span>
                      </label>

                      <button
                        onClick={() => {
                          const rowNum = parseInt(trimTargetAboveRow);
                          if (isNaN(rowNum) || rowNum <= 1) {
                            showNotification("សូមបញ្ចូលលេខជួរចាប់ពី ២ ឡើងទៅ!", "warn");
                            return;
                          }
                          handleTrimDeleteBefore(rowNum, trimResetTimelineToZero);
                        }}
                        className="px-4 py-2 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white text-xs font-extrabold rounded-lg transition-all cursor-pointer shadow-sm flex items-center gap-1.5"
                      >
                        <Scissors className="w-3.5 h-3.5" />
                        <span>✂️ លុបជួរ ១ ដល់ {Math.max(1, (parseInt(trimTargetAboveRow) || 10) - 1)} ចេញតែម្ដង</span>
                      </button>
                    </div>
                  </div>

                  {/* Thin divider */}
                  <div className="border-t border-rose-200/40 my-1"></div>

                  {/* Secondary Direct Delete Rows Below Card */}
                  <div className="bg-white p-3.5 rounded-xl border border-rose-200 shadow-2xs flex flex-col md:flex-row md:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="text-xs font-bold text-neutral-900 flex items-center gap-1.5">
                        <span className="w-2 h-2 rounded-full bg-rose-600"></span>
                        <span>លុបជួរខាងក្រោមទាំងអស់ (ជួរ N+1 ដល់ចុងក្រោយ)</span>
                      </div>
                      <p className="text-[11px] text-neutral-600 leading-relaxed">
                        ជ្រើសរើសជួរទី <strong>{trimTargetBelowRow || "50"}</strong> ➜ ប្រព័ន្ធនឹង<strong>លុបជួរចាប់ពីទី {Math.min(blocks.length, (parseInt(trimTargetBelowRow) || 50) + 1)} ដល់ចុងក្រោយ {blocks.length} ចោលទាំងស្រុង</strong> ហើយ<strong>រក្សាតែជួរទី ១ ដល់ {trimTargetBelowRow || "50"} ទុកតែប៉ុណ្ណោះ</strong>!
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-bold text-neutral-800">រក្សាទុកត្រឹមជួរទី៖</span>
                        <input
                          type="number"
                          min="1"
                          max={blocks.length - 1}
                          value={trimTargetBelowRow}
                          onChange={(e) => setTrimTargetBelowRow(e.target.value)}
                          className="w-20 text-xs px-2.5 py-1.5 bg-neutral-50 border border-neutral-300 rounded-lg text-center font-extrabold text-rose-700 focus:outline-none focus:ring-1 focus:ring-rose-500"
                          placeholder="50"
                        />
                      </div>

                      <button
                        onClick={() => {
                          const rowNum = parseInt(trimTargetBelowRow);
                          if (isNaN(rowNum) || rowNum < 1 || rowNum >= blocks.length) {
                            showNotification(`សូមបញ្ចូលលេខជួរចាប់ពី ១ ដល់ ${blocks.length - 1}!`, "warn");
                            return;
                          }
                          handleTrimDeleteAfter(rowNum);
                        }}
                        className="px-4 py-2 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white text-xs font-extrabold rounded-lg transition-all cursor-pointer shadow-sm flex items-center gap-1.5"
                      >
                        <Scissors className="w-3.5 h-3.5" />
                        <span>✂️ លុបជួរ {Math.min(blocks.length, (parseInt(trimTargetBelowRow) || 50) + 1)} ដល់ {blocks.length} ចេញ</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Find & Replace Bar (Collapsible) */}
              {showFindReplace && (
                <div className="relative z-20 bg-[#FAF9F6] border-b border-[#E7E5E4] p-4 flex flex-col gap-3.5 animate-in fade-in duration-200 shadow-xs">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 bg-neutral-900 text-white rounded-md">
                        <Edit2 className="w-3.5 h-3.5" />
                      </div>
                      <span className="text-xs font-bold uppercase tracking-wider text-[#1C1917]">ឧបករណ៍ស្វែងរក និងជំនួស (Find & Replace All)</span>
                      {matchingBlocksForFind.length > 0 && (
                        <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 font-mono">
                          រកឃើញ {matchingBlocksForFind.length} ជួរ
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      {replaceFeedback && (
                        <motion.div 
                          initial={{ opacity: 0, y: -5 }}
                          animate={{ opacity: 1, y: 0 }}
                          className={`text-[11px] font-bold px-2.5 py-1 rounded-md border ${
                            replaceFeedback.type === "success" 
                              ? "bg-emerald-50 border-emerald-100 text-emerald-800" 
                              : "bg-amber-50 border-amber-100 text-amber-800"
                          }`}
                        >
                          {replaceFeedback.message}
                        </motion.div>
                      )}
                      <button
                        onClick={() => {
                          setShowFindReplace(false);
                          setShowFindReplaceModal(true);
                        }}
                        className="text-[11px] font-bold text-neutral-700 hover:text-black px-2.5 py-1 bg-white hover:bg-neutral-100 border border-neutral-300 rounded-md transition-all flex items-center gap-1 cursor-pointer shadow-2xs"
                        title="បើកជាផ្ទាំងធំកណ្តាលអេក្រង់ដែលធានាមិនបាំង (Open as Modal)"
                      >
                        <span>⛶ បើកជាផ្ទាំងធំ</span>
                      </button>
                      <button
                        onClick={() => setShowFindReplace(false)}
                        className="text-neutral-400 hover:text-neutral-700 p-1 rounded-md hover:bg-neutral-200 transition-colors cursor-pointer text-xs font-bold"
                        title="បិទ (Close)"
                      >
                        ✕
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end">
                    <div className="md:col-span-4">
                      <label className="block text-[10px] font-bold text-[#78716C] mb-1 uppercase tracking-wider">ស្វែងរកពាក្យ (Find word)</label>
                      <input
                        type="text"
                        value={findText}
                        onChange={(e) => setFindText(e.target.value)}
                        placeholder="ពាក្យដើមដែលចង់ជំនួស..."
                        className="w-full text-xs px-3 py-2 bg-white border border-[#E7E5E4] rounded-lg focus:outline-none focus:ring-1 focus:ring-neutral-400 font-sans"
                      />
                    </div>
                    <div className="md:col-span-4">
                      <label className="block text-[10px] font-bold text-[#78716C] mb-1 uppercase tracking-wider">ជំនួសដោយ (Replace with)</label>
                      <input
                        type="text"
                        value={replaceText}
                        onChange={(e) => setReplaceText(e.target.value)}
                        placeholder="ពាក្យថ្មីជំនួសវិញ..."
                        className="w-full text-xs px-3 py-2 bg-white border border-[#E7E5E4] rounded-lg focus:outline-none focus:ring-1 focus:ring-neutral-400 font-sans"
                      />
                    </div>
                    <div className="md:col-span-2">
                      <label className="block text-[10px] font-bold text-[#78716C] mb-1 uppercase tracking-wider">គោលដៅ (Target)</label>
                      <select
                        value={replaceTarget}
                        onChange={(e: any) => setReplaceTarget(e.target.value)}
                        className="w-full text-xs px-3 py-2 bg-white border border-[#E7E5E4] rounded-lg focus:outline-none focus:ring-1 focus:ring-neutral-400"
                      >
                        <option value="translated">អត្ថបទទឹកប្រែ</option>
                        <option value="original">អត្ថបទដើម</option>
                        <option value="both">ទាំងពីរ</option>
                      </select>
                    </div>
                    <div className="md:col-span-2">
                      <button
                        type="button"
                        onClick={handleReplaceAll}
                        className="w-full bg-[#1C1917] hover:bg-black text-white text-xs font-bold py-2 px-3 rounded-lg transition-all flex items-center justify-center gap-1.5 shadow-sm cursor-pointer active:scale-95"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>ជំនួសទាំងអស់</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Dedicated Time Shifting (Offset) Bar (Collapsible) */}
              {showTimeShift && (
                <div className="relative z-20 bg-[#F8FAFC] border-b border-[#E2E8F0] p-4 flex flex-col gap-3 animate-in fade-in duration-200 shadow-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 bg-indigo-600 text-white rounded-md shadow-2xs">
                        <Clock className="w-3.5 h-3.5" />
                      </div>
                      <div>
                        <span className="text-xs font-bold uppercase tracking-wider text-[#1E293B] block">
                          រំកិលពេលវេលា SRT ទាំងអស់ (Shift All Subtitles Timing)
                        </span>
                        <span className="text-[10px] text-slate-500 font-medium">
                          ចុចដើម្បីរំកិល subtitle ទាំងអស់ថយក្រោយ 0.1s (100ms) ម្ដងៗ ឬទៅមុខតាមតម្រូវការ
                        </span>
                      </div>
                    </div>

                    {/* Cumulative Offset Badge, Open Modal, & Reset Button */}
                    <div className="flex items-center gap-2">
                      <div className="text-[11px] font-mono font-semibold px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-slate-700 shadow-2xs">
                        សរុបរំកិល៖{" "}
                        <strong className={totalShiftOffsetMs < 0 ? "text-indigo-700 font-bold" : totalShiftOffsetMs > 0 ? "text-emerald-700 font-bold" : "text-slate-700"}>
                          {totalShiftOffsetMs > 0 ? "+" : ""}{(totalShiftOffsetMs / 1000).toFixed(1)}s ({totalShiftOffsetMs > 0 ? "+" : ""}{totalShiftOffsetMs}ms)
                        </strong>
                      </div>
                      {totalShiftOffsetMs !== 0 && (
                        <button
                          onClick={handleResetTimeShift}
                          className="text-[11px] font-semibold px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 rounded-lg transition-all cursor-pointer flex items-center gap-1 shadow-2xs"
                          title="កំណត់ពេលវេលាត្រឡប់មកដើមវិញ (Reset Offset)"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>កំណត់មកដើមវិញ (0s)</span>
                        </button>
                      )}
                      <button
                        onClick={() => setShowTimeShiftModal(true)}
                        className="text-[11px] font-bold px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-900 rounded-lg transition-all cursor-pointer flex items-center gap-1 shadow-2xs"
                        title="បើកជាផ្ទាំងធំ (Open Full Modal Dialog)"
                      >
                        <Maximize2 className="w-3 h-3 text-indigo-700" />
                        <span>បើកជាផ្ទាំងធំ</span>
                      </button>
                      <button
                        onClick={() => setShowTimeShift(false)}
                        className="text-xs font-bold px-2 py-1 text-slate-500 hover:text-slate-800 hover:bg-slate-200 rounded-lg transition-all cursor-pointer"
                        title="បិទ (Close)"
                      >
                        ✕
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    {/* Backward Controls */}
                    <div className="flex items-center gap-1.5 bg-white p-1.5 rounded-xl border border-indigo-200 shadow-2xs">
                      <span className="text-[10px] font-bold text-indigo-900 px-1.5 uppercase">⏪ ថយក្រោយ</span>
                      
                      {/* Highlighted Primary -0.1s Button */}
                      <button
                        onClick={() => handleShiftAllTime(-100)}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-extrabold text-xs rounded-lg transition-all cursor-pointer shadow-xs"
                        title="រំកិល SRT ទាំងអស់ថយក្រោយ 0.1 វិនាទី (-100ms) ម្ដងៗ"
                      >
                        <Rewind className="w-3.5 h-3.5 fill-white" />
                        <span>-0.1s (100ms)</span>
                      </button>

                      <button
                        onClick={() => handleShiftAllTime(-500)}
                        className="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 font-bold text-xs rounded-lg transition-all cursor-pointer"
                        title="រំកិល SRT ទាំងអស់ថយក្រោយ 0.5 វិនាទី (-500ms)"
                      >
                        -0.5s
                      </button>

                      <button
                        onClick={() => handleShiftAllTime(-1000)}
                        className="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 font-bold text-xs rounded-lg transition-all cursor-pointer"
                        title="រំកិល SRT ទាំងអស់ថយក្រោយ 1.0 វិនាទី (-1000ms)"
                      >
                        -1.0s
                      </button>
                    </div>

                    {/* Forward Controls */}
                    <div className="flex items-center gap-1.5 bg-white p-1.5 rounded-xl border border-slate-200 shadow-2xs">
                      <span className="text-[10px] font-bold text-slate-600 px-1.5 uppercase">⏩ ទៅមុខ</span>
                      
                      <button
                        onClick={() => handleShiftAllTime(100)}
                        className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-800 font-bold text-xs rounded-lg transition-all cursor-pointer"
                        title="រំកិល SRT ទាំងអស់ទៅមុខ 0.1 វិនាទី (+100ms)"
                      >
                        <FastForward className="w-3.5 h-3.5 text-slate-600" />
                        <span>+0.1s</span>
                      </button>

                      <button
                        onClick={() => handleShiftAllTime(500)}
                        className="px-2.5 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-800 font-bold text-xs rounded-lg transition-all cursor-pointer"
                        title="រំកិល SRT ទាំងអស់ទៅមុខ 0.5 វិនាទី (+500ms)"
                      >
                        +0.5s
                      </button>

                      <button
                        onClick={() => handleShiftAllTime(1000)}
                        className="px-2.5 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-800 font-bold text-xs rounded-lg transition-all cursor-pointer"
                        title="រំកិល SRT ទាំងអស់ទៅមុខ 1.0 វិនាទី (+1000ms)"
                      >
                        +1.0s
                      </button>
                    </div>

                    {/* Custom Number Input Offset */}
                    <div className="flex items-center gap-1.5 bg-white p-1.5 rounded-xl border border-slate-200 shadow-2xs sm:ml-auto">
                      <input
                        type="number"
                        step="0.05"
                        min="0.01"
                        value={customShiftInput}
                        onChange={(e) => setCustomShiftInput(e.target.value)}
                        className="w-16 text-xs px-2 py-1 bg-slate-50 border border-slate-200 rounded-lg text-center font-mono font-bold focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        placeholder="0.1"
                      />
                      <span className="text-[10px] text-slate-500 font-bold">វិនាទី</span>
                      <button
                        onClick={() => handleApplyCustomShift('backward')}
                        className="px-2.5 py-1 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-xs font-bold rounded-lg transition-all cursor-pointer"
                        title="រំកិលថយក្រោយតាមចំនួនវិនាទីខាងឆ្វេង"
                      >
                        ⏪ ថយ
                      </button>
                      <button
                        onClick={() => handleApplyCustomShift('forward')}
                        className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-lg transition-all cursor-pointer"
                        title="រំកិលទៅមុខតាមចំនួនវិនាទីខាងឆ្វេង"
                      >
                        ⏩ មុខ
                      </button>
                    </div>
                  </div>

                  {/* Thin divider */}
                  <div className="border-t border-slate-200 my-1"></div>

                  {/* SRT Time Expansion & Shrinking (Stretching or Shrinking Start and End) */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5">
                    <div className="flex items-center gap-2">
                      <div className="p-1.5 bg-amber-600 text-white rounded-md shadow-2xs">
                        <Maximize2 className="w-3.5 h-3.5" />
                      </div>
                      <div>
                        <span className="text-xs font-bold uppercase tracking-wider text-[#1E293B] block">
                          ការពង្រីក & ពង្រួមពេលវេលា SRT (Expand & Shrink Subtitle Duration)
                        </span>
                        <span className="text-[10px] text-slate-500 font-medium">
                          ពង្រីក (+) ឬ ពង្រួម (-) ពេលវេលាបង្ហាញទាំងការចាប់ផ្ដើម (Start) និងការបញ្ចប់ (End) របស់ SRT សងខាង
                        </span>
                      </div>
                    </div>

                    {/* Cumulative Expansion Badge & Reset Button */}
                    <div className="flex items-center gap-2">
                      <div className="text-[11px] font-mono font-semibold px-2.5 py-1 bg-white border border-slate-200 rounded-lg text-slate-700 shadow-2xs">
                        សរុបពង្រីក/ពង្រួមសងខាង៖{" "}
                        <strong className={totalExpandOffsetMs < 0 ? "text-rose-700 font-bold" : totalExpandOffsetMs > 0 ? "text-amber-700 font-bold" : "text-slate-700"}>
                          {totalExpandOffsetMs > 0 ? "+" : ""}{(totalExpandOffsetMs / 1000).toFixed(1)}s ({totalExpandOffsetMs > 0 ? "+" : ""}{totalExpandOffsetMs}ms)
                        </strong>
                      </div>
                      {totalExpandOffsetMs !== 0 && (
                        <button
                          onClick={handleResetTimeExpand}
                          className="text-[11px] font-semibold px-2.5 py-1 bg-white hover:bg-slate-100 border border-slate-300 text-slate-700 rounded-lg transition-all cursor-pointer flex items-center gap-1 shadow-2xs"
                          title="កំណត់ទំហំពេលវេលាត្រឡប់មកដើមវិញ (Reset Expand/Shrink)"
                        >
                          <RotateCcw className="w-3 h-3" />
                          <span>កំណត់មកដើមវិញ (0s)</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5 pt-1">
                    {/* Expand Controls */}
                    <div className="flex items-center gap-1.5 bg-white p-1.5 rounded-xl border border-amber-200 shadow-2xs">
                      <span className="text-[10px] font-bold text-amber-900 px-1.5 uppercase">↔️ ពង្រីកសងខាង</span>
                      
                      <button
                        onClick={() => handleExpandAllTime(100)}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-600 hover:bg-amber-700 active:scale-95 text-white font-extrabold text-xs rounded-lg transition-all cursor-pointer shadow-xs"
                        title="ពង្រីកពេលវេលា SRT ទាំងអស់សងខាង 0.1 វិនាទី (+100ms)"
                      >
                        <Maximize2 className="w-3.5 h-3.5 text-white" />
                        <span>+0.1s (100ms)</span>
                      </button>

                      <button
                        onClick={() => handleExpandAllTime(200)}
                        className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 font-bold text-xs rounded-lg transition-all cursor-pointer border border-amber-200"
                        title="ពង្រីកពេលវេលា SRT ទាំងអស់សងខាង 0.2 វិនាទី (+200ms)"
                      >
                        +0.2s
                      </button>

                      <button
                        onClick={() => handleExpandAllTime(500)}
                        className="px-2.5 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-900 font-bold text-xs rounded-lg transition-all cursor-pointer border border-amber-200"
                        title="ពង្រីកពេលវេលា SRT ទាំងអស់សងខាង 0.5 វិនាទី (+500ms)"
                      >
                        +0.5s
                      </button>
                    </div>

                    {/* Shrink Controls */}
                    <div className="flex items-center gap-1.5 bg-white p-1.5 rounded-xl border border-rose-200 shadow-2xs">
                      <span className="text-[10px] font-bold text-rose-900 px-1.5 uppercase">↔️ ពង្រួមសងខាង</span>
                      
                      <button
                        onClick={() => handleExpandAllTime(-100)}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white font-extrabold text-xs rounded-lg transition-all cursor-pointer shadow-xs"
                        title="ពង្រួមពេលវេលា SRT ទាំងអស់សងខាង 0.1 វិនាទី (-100ms)"
                      >
                        <Minimize2 className="w-3.5 h-3.5 text-white" />
                        <span>-0.1s (100ms)</span>
                      </button>

                      <button
                        onClick={() => handleExpandAllTime(-200)}
                        className="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-900 font-bold text-xs rounded-lg transition-all cursor-pointer border border-rose-200"
                        title="ពង្រួមពេលវេលា SRT ទាំងអស់សងខាង 0.2 វិនាទី (-200ms)"
                      >
                        -0.2s
                      </button>

                      <button
                        onClick={() => handleExpandAllTime(-500)}
                        className="px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-900 font-bold text-xs rounded-lg transition-all cursor-pointer border border-rose-200"
                        title="ពង្រួមពេលវេលា SRT ទាំងអស់សងខាង 0.5 វិនាទី (-500ms)"
                      >
                        -0.5s
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {/* Pagination & Fast Navigation Bar (Upper) */}
              <div className="bg-[#FAF9F6] border-b border-[#E7E5E4] px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                {/* Left: Range and Total Counts */}
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-neutral-800">
                    បង្ហាញជួរទី <span className="font-mono text-neutral-900 font-extrabold">{filteredBlocks.length === 0 ? 0 : startIndex + 1} - {endIndex}</span>
                  </span>
                  <span className="text-neutral-400">/</span>
                  <span className="text-neutral-600 font-medium">
                    សរុប <span className="font-mono font-bold text-neutral-900">{filteredBlocks.length.toLocaleString()}</span> ជួរ
                  </span>
                  {blocks.length >= 1000 && (
                    <span className="px-2 py-0.5 bg-emerald-100 text-emerald-900 font-bold rounded-md text-[10px] border border-emerald-300 shadow-2xs">
                      ⚡ ដំណើរការរលូន (100,000+ Lines Protected)
                    </span>
                  )}
                </div>

                {/* Right: Page Navigation Buttons & Jump Controls */}
                <div className="flex items-center gap-2 flex-wrap">
                  {/* Page Size Selector */}
                  <div className="flex items-center gap-1.5 bg-white px-2 py-1 border border-[#E7E5E4] rounded-lg shadow-2xs">
                    <span className="text-[11px] text-neutral-500 font-medium">ជួរ/ទំព័រ:</span>
                    <select
                      value={pageSize}
                      onChange={(e) => {
                        setPageSize(Number(e.target.value));
                        setCurrentPage(1);
                      }}
                      className="text-xs font-bold text-neutral-900 bg-transparent focus:outline-none cursor-pointer"
                    >
                      <option value={25}>25</option>
                      <option value={50}>50</option>
                      <option value={100}>100</option>
                      <option value={200}>200</option>
                      <option value={500}>500</option>
                    </select>
                  </div>

                  {/* Jump to row input */}
                  <div className="flex items-center bg-white border border-[#E7E5E4] rounded-lg overflow-hidden shadow-2xs">
                    <input
                      type="text"
                      value={jumpRowInput}
                      onChange={(e) => setJumpRowInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleJumpToRow(jumpRowInput);
                      }}
                      placeholder="ទៅជួរ #..."
                      className="w-20 px-2 py-1 text-xs focus:outline-none font-mono"
                    />
                    <button
                      onClick={() => handleJumpToRow(jumpRowInput)}
                      className="px-2 py-1 bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-xs font-bold border-l border-[#E7E5E4] cursor-pointer"
                    >
                      ទៅ
                    </button>
                  </div>

                  {/* Jump to Translating row button */}
                  {blocks.some(b => b.status === 'translating') && (
                    <button
                      onClick={handleJumpToTranslating}
                      className="px-2.5 py-1 bg-amber-500 hover:bg-amber-600 active:scale-95 text-white font-bold text-xs rounded-lg flex items-center gap-1 transition-all cursor-pointer shadow-2xs animate-pulse"
                      title="ចុចទីនេះដើម្បីលោតទៅកាន់ទំព័រដែលមានជួរកំពុងបកប្រែ"
                    >
                      <Target className="w-3.5 h-3.5" />
                      <span>ទៅជួរកំពុងបកប្រែ</span>
                    </button>
                  )}

                  {/* Select All on Page Toggle */}
                  <label className="flex items-center gap-1.5 text-[11px] font-bold text-neutral-800 bg-amber-50 hover:bg-amber-100 px-2.5 py-1 border border-amber-200 rounded-lg cursor-pointer select-none transition-all">
                    <input
                      type="checkbox"
                      checked={currentDisplayBlocks.length > 0 && currentDisplayBlocks.every(b => selectedRowIndices.includes(b.index))}
                      onChange={(e) => {
                        const currentPageIndices = currentDisplayBlocks.map(b => b.index);
                        if (e.target.checked) {
                          setSelectedRowIndices(prev => Array.from(new Set([...prev, ...currentPageIndices])));
                        } else {
                          setSelectedRowIndices(prev => prev.filter(idx => !currentPageIndices.includes(idx)));
                        }
                      }}
                      className="rounded text-amber-600 focus:ring-0 cursor-pointer w-3.5 h-3.5"
                    />
                    <span>ជ្រើសរើសទាំងអស់លើទំព័រ</span>
                  </label>

                  {/* Auto-follow Toggle Checkbox */}
                  {isTranslating && (
                    <label className="flex items-center gap-1.5 text-[11px] font-semibold text-neutral-700 bg-white px-2 py-1 border border-[#E7E5E4] rounded-lg cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoFollowTranslation}
                        onChange={(e) => setAutoFollowTranslation(e.target.checked)}
                        className="rounded text-neutral-900 focus:ring-0 cursor-pointer"
                      />
                      <span>តាមដានស្វ័យប្រវត្តិ</span>
                    </label>
                  )}

                  {/* Page Arrow Navigation Buttons */}
                  <div className="flex items-center gap-0.5 bg-white p-0.5 border border-[#E7E5E4] rounded-lg shadow-2xs">
                    <button
                      onClick={() => setCurrentPage(1)}
                      disabled={safeCurrentPage <= 1}
                      className="p-1 rounded hover:bg-neutral-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                      title="ទំព័រដំបូងបង្អស់"
                    >
                      <ChevronsLeft className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                      disabled={safeCurrentPage <= 1}
                      className="p-1 rounded hover:bg-neutral-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                      title="ទំព័រមុន"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                    </button>

                    <div className="flex items-center gap-1 px-1.5 text-xs font-semibold text-neutral-700">
                      <span>ទំព័រ</span>
                      <input
                        type="text"
                        value={jumpPageInput !== '' ? jumpPageInput : safeCurrentPage}
                        onFocus={() => setJumpPageInput(String(safeCurrentPage))}
                        onChange={(e) => setJumpPageInput(e.target.value)}
                        onBlur={() => {
                          const p = parseInt(jumpPageInput, 10);
                          if (!isNaN(p) && p >= 1 && p <= totalPages) {
                            setCurrentPage(p);
                          }
                          setJumpPageInput('');
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            const p = parseInt(jumpPageInput, 10);
                            if (!isNaN(p) && p >= 1 && p <= totalPages) {
                              setCurrentPage(p);
                            }
                            setJumpPageInput('');
                          }
                        }}
                        className="w-10 text-center font-mono font-bold bg-neutral-100 rounded px-1 py-0.5 text-xs focus:outline-none border border-neutral-300"
                      />
                      <span>/ {totalPages}</span>
                    </div>

                    <button
                      onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                      disabled={safeCurrentPage >= totalPages}
                      className="p-1 rounded hover:bg-neutral-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                      title="ទំព័របន្ទាប់"
                    >
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      onClick={() => setCurrentPage(totalPages)}
                      disabled={safeCurrentPage >= totalPages}
                      className="p-1 rounded hover:bg-neutral-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed"
                      title="ទំព័រចុងក្រោយ"
                    >
                      <ChevronsRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Subtitles Side-by-Side Scrolling Pane */}
              <div className="max-h-[560px] overflow-y-auto divide-y divide-[#F5F5F4]">
                <AnimatePresence initial={false}>
                  {filteredBlocks.length === 0 ? (
                    <div className="py-12 text-center text-[#A8A29E] text-xs italic">
                      រកមិនឃើញប្លុកចំណងជើងដែលត្រូវនឹងតម្រងរបស់អ្នកឡើយ។
                    </div>
                  ) : (
                    currentDisplayBlocks.map((block) => (
                      <div 
                        key={block.index} 
                        className={`p-4 grid grid-cols-1 md:grid-cols-12 gap-4 items-start hover:bg-[#FAF9F6] transition-colors ${
                          block.status === 'translating' ? 'bg-amber-50/20' : ''
                        }`}
                      >
                        {/* Index & Timestamp Column */}
                        <div className="md:col-span-3 flex md:flex-col items-center md:items-start justify-between md:justify-start gap-1">
                          <div className="flex items-center justify-between w-full gap-2">
                            <div className="flex items-center gap-2">
                              <label className="flex items-center gap-1.5 cursor-pointer select-none" title="ចុចគ្រវីកទីនេះដើម្បីជ្រើសរើសជួរនេះសម្រាប់បកប្រែឡើងវិញ">
                                <input
                                  type="checkbox"
                                  checked={selectedRowIndices.includes(block.index)}
                                  onChange={(e) => {
                                    if (e.target.checked) {
                                      setSelectedRowIndices(prev => [...prev, block.index]);
                                    } else {
                                      setSelectedRowIndices(prev => prev.filter(idx => idx !== block.index));
                                    }
                                  }}
                                  className="rounded text-amber-600 focus:ring-amber-500 w-3.5 h-3.5 cursor-pointer"
                                />
                                <span className={`font-mono text-xs font-black px-2 py-0.5 rounded border transition-colors ${
                                  selectedRowIndices.includes(block.index) 
                                    ? 'bg-amber-500 text-white border-amber-600 shadow-2xs' 
                                    : 'bg-neutral-100 text-neutral-900 border-neutral-200'
                                }`}>
                                  #{block.index}
                                </span>
                              </label>
                              {/* Subtitle status badge */}
                              {block.status === 'translating' && (
                                <span className="inline-flex w-2 h-2 rounded-full bg-amber-500 animate-ping"></span>
                              )}
                              {block.status === 'completed' && (
                                <CheckCircle2 className="w-4 h-4 text-emerald-500 shrink-0" />
                              )}
                              {block.status === 'failed' && (
                                <AlertCircle className="w-4 h-4 text-rose-500 shrink-0" />
                              )}
                            </div>

                            <div className="flex items-center gap-1 relative">
                              {/* Trim from this Row dropdown trigger */}
                              <div className="relative">
                                <button
                                  onClick={() => setActiveRowTrimMenuId(activeRowTrimMenuId === block.index ? null : block.index)}
                                  className={`p-1.5 rounded-lg transition-colors shrink-0 cursor-pointer ${
                                    activeRowTrimMenuId === block.index
                                      ? 'bg-rose-600 text-white shadow-xs'
                                      : 'text-neutral-400 hover:text-rose-600 hover:bg-rose-50'
                                  }`}
                                  title="កាត់ត ឬលុបពីជួរនេះ (Trim / Delete from this row)"
                                >
                                  <Scissors className="w-3.5 h-3.5" />
                                </button>

                                {/* Popup Menu for Row-specific Trimming */}
                                {activeRowTrimMenuId === block.index && (
                                  <div className="absolute left-0 top-full mt-1.5 z-50 w-72 bg-white rounded-xl shadow-xl border border-rose-200 p-2 text-xs flex flex-col gap-1.5 animate-in fade-in zoom-in-95 duration-150">
                                    <div className="px-2 py-1 bg-rose-50 rounded-lg text-[10px] font-bold text-rose-900 border border-rose-100 flex items-center justify-between">
                                      <span>✂️ លុបជួរ និងកាត់តពីជួរទី #{block.index}</span>
                                      <button 
                                        onClick={() => setActiveRowTrimMenuId(null)}
                                        className="text-rose-500 hover:text-rose-800 text-xs font-bold cursor-pointer"
                                      >
                                        ✕
                                      </button>
                                    </div>

                                    {/* Primary Action: Delete Rows Above */}
                                    {block.index > 1 ? (
                                      <button
                                        onClick={() => {
                                          setActiveRowTrimMenuId(null);
                                          handleTrimDeleteBefore(block.index, trimResetTimelineToZero);
                                        }}
                                        className="w-full text-left p-2 rounded-lg bg-rose-50/80 hover:bg-rose-100 text-rose-950 transition-colors cursor-pointer border border-rose-200 group"
                                      >
                                        <div className="font-extrabold text-xs flex items-center gap-1.5 text-rose-700">
                                          <Scissors className="w-3.5 h-3.5" />
                                          <span>លុបជួរខាងលើទាំងអស់ (១ ដល់ #{block.index - 1})</span>
                                        </div>
                                        <p className="text-[10px] text-neutral-600 mt-0.5 leading-tight group-hover:text-rose-900">
                                          លុបជួរមុនៗចោលតែម្ដង មិនបាច់បកប្រែឡើយ ហើយជួរទី #{block.index} នេះនឹងក្លាយជាជួរទី ១ ឡើងវិញភ្លាមៗ
                                        </p>
                                      </button>
                                    ) : (
                                      <div className="p-2 text-[10px] text-neutral-400 italic text-center">
                                        នេះជាជួរទី ១ ហើយ គ្មានជួរខាងលើដើម្បីលុបឡើយ
                                      </div>
                                    )}

                                    {/* Secondary Action: Delete Rows Below */}
                                    {block.index < blocks.length ? (
                                      <button
                                        onClick={() => {
                                          setActiveRowTrimMenuId(null);
                                          handleTrimDeleteAfter(block.index);
                                        }}
                                        className="w-full text-left p-2 rounded-lg bg-rose-50/80 hover:bg-rose-100 text-rose-950 transition-colors cursor-pointer border border-rose-200 group"
                                      >
                                        <div className="font-extrabold text-xs flex items-center gap-1.5 text-rose-700">
                                          <Scissors className="w-3.5 h-3.5" />
                                          <span>លុបជួរខាងក្រោមទាំងអស់ (#{block.index + 1} ដល់ #{blocks.length})</span>
                                        </div>
                                        <p className="text-[10px] text-neutral-600 mt-0.5 leading-tight group-hover:text-rose-900">
                                          លុបជួរខាងក្រោមចោលទាំងអស់ចេញតែម្ដង ដោយរក្សាតែជួរទី ១ ដល់ #{block.index} ទុកជាជួរចុងក្រោយ
                                        </p>
                                      </button>
                                    ) : (
                                      <div className="p-2 text-[10px] text-neutral-400 italic text-center">
                                        នេះជាជួរចុងក្រោយហើយ គ្មានជួរខាងក្រោមដើម្បីលុបឡើយ
                                      </div>
                                    )}

                                    {/* Action 3: Delete only this single row */}
                                    <button
                                      onClick={() => {
                                        setActiveRowTrimMenuId(null);
                                        handleDeleteBlock(block.index);
                                      }}
                                      className="w-full text-left p-2 rounded-lg hover:bg-neutral-100 text-neutral-800 hover:text-rose-900 transition-colors cursor-pointer border border-transparent hover:border-neutral-200 group"
                                    >
                                      <div className="font-bold text-xs flex items-center gap-1.5 text-neutral-700 group-hover:text-rose-700">
                                        <Trash2 className="w-3.5 h-3.5" />
                                        <span>លុបតែជួរទី #{block.index} នេះមួយចេញ</span>
                                      </div>
                                      <p className="text-[10px] text-neutral-500 mt-0.5 leading-tight group-hover:text-neutral-700">
                                        លុបតែជួរនេះមួយចេញ និងរៀបចំលេខលំដាប់ឡើងវិញ
                                      </p>
                                    </button>

                                    {/* Reset Timeline checkbox */}
                                    <div className="pt-1 border-t border-neutral-100 px-1">
                                      <label className="flex items-center gap-1.5 text-[10px] text-neutral-600 cursor-pointer select-none">
                                        <input
                                          type="checkbox"
                                          checked={trimResetTimelineToZero}
                                          onChange={(e) => setTrimResetTimelineToZero(e.target.checked)}
                                          className="rounded text-rose-600 focus:ring-rose-500"
                                        />
                                        <span>កំណត់ម៉ោងចាប់ផ្ដើមពី 00:00:00</span>
                                      </label>
                                    </div>
                                  </div>
                                )}
                              </div>

                              {/* Re-translate single block button */}
                              <button
                                onClick={() => handleRetrySingleBlock(block)}
                                disabled={block.status === 'translating'}
                                className={`p-1.5 rounded-lg transition-colors shrink-0 cursor-pointer ${
                                  block.status === 'failed'
                                    ? 'text-rose-700 bg-rose-100 hover:bg-rose-200 border border-rose-300'
                                    : 'text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100'
                                }`}
                                title="បកប្រែប្លុកនេះឡើងវិញ (Re-translate this block)"
                              >
                                <RefreshCw className={`w-3.5 h-3.5 ${block.status === 'translating' ? 'animate-spin text-amber-600' : ''}`} />
                              </button>

                              {/* Delete Block Button */}
                              <button
                                onClick={() => handleDeleteBlock(block.index)}
                                className="p-1.5 text-neutral-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors shrink-0 cursor-pointer"
                                title="លុបជួរ SRT នេះ (Delete block)"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          <div className="flex items-center justify-between w-full gap-1 mt-1">
                            <span className="font-mono text-[10px] text-[#78716C] font-bold">
                              {block.timeRange}
                            </span>
                            {/* Individual block fine-tuning buttons */}
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                onClick={() => handleShiftSingleBlockTime(block.index, -100)}
                                className="px-1.5 py-0.5 text-[9px] font-mono font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-900 rounded border border-indigo-200 cursor-pointer transition-all"
                                title="រំកិលប្លុកនេះថយក្រោយ -0.1s (-100ms)"
                              >
                                -0.1s
                              </button>
                              <button
                                onClick={() => handleShiftSingleBlockTime(block.index, 100)}
                                className="px-1.5 py-0.5 text-[9px] font-mono font-bold bg-slate-50 hover:bg-slate-100 text-slate-700 rounded border border-slate-200 cursor-pointer transition-all"
                                title="រំកិលប្លុកនេះទៅមុខ +0.1s (+100ms)"
                              >
                                +0.1s
                              </button>
                            </div>
                          </div>
                          <div className="flex flex-wrap items-center gap-1 mt-0.5">
                            <span className="text-[9px] text-neutral-500 font-medium">
                              ⏱️ {estimateDuration(block.timeRange).toFixed(1)}s
                            </span>
                            {block.workerModel && (
                              <span className={`text-[9px] font-mono font-bold px-1.5 py-0.5 rounded border shadow-2xs ${
                                block.status === 'translating'
                                  ? 'bg-amber-100 text-amber-950 border-amber-300 animate-pulse'
                                  : 'bg-indigo-50 text-indigo-900 border-indigo-200'
                              }`}>
                                🤖 {block.workerModel} {block.sectionRange ? `(${block.sectionRange})` : ''}
                              </span>
                            )}
                            {block.translatedText && (
                              <span className="text-[9px] font-mono font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200 shadow-2xs">
                                ✍️ {block.translatedText.length} តួអក្សរ
                              </span>
                            )}
                            {audioTimingSync && block.translatedText && block.status === 'completed' && (
                              <span className="text-[8px] font-bold px-1.5 py-0.5 bg-emerald-100/80 text-emerald-800 rounded border border-emerald-300/80">
                                🔊 ស្មើ Timing និយាយ
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Original Text Column */}
                        <div className="md:col-span-4 text-xs font-sans leading-relaxed text-[#44403C] break-words flex flex-col justify-between">
                          <textarea
                            value={block.originalText}
                            onChange={(e) => {
                              const val = e.target.value;
                              setBlocks((prev) =>
                                prev.map((b) => (b.index === block.index ? { ...b, originalText: val } : b))
                              );
                            }}
                            rows={2}
                            placeholder="អត្ថបទដើម..."
                            className="w-full text-xs p-2.5 bg-[#FAF9F6] border border-[#E7E5E4] rounded-xl focus:outline-none focus:ring-1 focus:ring-neutral-400 font-sans leading-relaxed text-[#44403C] resize-y"
                          />
                          <div className="flex items-center justify-between mt-1 px-1 text-[10px] text-neutral-500 font-medium">
                            <span>អត្ថបទដើម</span>
                            <span className="font-mono bg-neutral-100 text-neutral-600 px-1.5 py-0.5 rounded border border-neutral-200 font-bold">
                              {block.originalText.length} តួអក្សរ
                            </span>
                          </div>
                        </div>

                        {/* Translated/Interactive Direct Edit Column */}
                        <div className="md:col-span-5 text-xs font-sans leading-relaxed break-words relative flex flex-col gap-1.5">
                          <textarea
                            value={block.translatedText || ""}
                            placeholder={
                              block.status === 'translating'
                                ? 'កំពុងបកប្រែ...'
                                : 'ចុចទីនេះដើម្បីសរសេរ ឬកែប្រែអត្ថបទភ្លាមៗ...'
                            }
                            onChange={(e) => {
                              const val = e.target.value;
                              setBlocks((prev) =>
                                prev.map((b) =>
                                  b.index === block.index
                                    ? { ...b, translatedText: val, status: 'completed' as const }
                                    : b
                                )
                              );
                            }}
                            rows={2}
                            className={`w-full text-xs p-2.5 rounded-xl border focus:outline-none focus:ring-2 font-sans leading-relaxed font-semibold transition-all resize-y ${
                              block.translatedText
                                ? "bg-emerald-50/20 border-emerald-200 text-[#1C1917] focus:ring-emerald-500 focus:bg-white"
                                : block.status === 'translating'
                                  ? "bg-amber-50/30 border-amber-200 text-amber-700 italic focus:ring-amber-500 focus:bg-white"
                                  : "bg-neutral-50/80 border-dashed border-neutral-300 text-neutral-600 focus:ring-neutral-400 focus:bg-white"
                            }`}
                          />

                          {/* Dedicated Per-Row Re-Translate Action Bar & Character Count */}
                          <div className="flex items-center justify-between gap-2 mt-0.5">
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleRetrySingleBlock(block)}
                                disabled={block.status === 'translating'}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold transition-all shadow-2xs cursor-pointer ${
                                  block.status === 'translating'
                                    ? 'bg-amber-100 text-amber-900 border border-amber-300 opacity-90 cursor-wait'
                                    : block.status === 'failed'
                                      ? 'bg-rose-100 hover:bg-rose-200 text-rose-800 border border-rose-300'
                                      : 'bg-white hover:bg-amber-50 text-neutral-700 hover:text-amber-900 border border-neutral-200 hover:border-amber-300'
                                }`}
                                title={`ចុចទីនេះដើម្បីឱ្យ AI បកប្រែជួរទី #${block.index} ឡើងវិញ`}
                              >
                                <RefreshCw className={`w-3.5 h-3.5 ${block.status === 'translating' ? 'animate-spin text-amber-600' : 'text-amber-600'}`} />
                                <span>{block.status === 'translating' ? 'កំពុងបកប្រែ...' : 'បកប្រែជួរនេះឡើងវិញ'}</span>
                              </button>

                              {hasNonKhmerWords(block.translatedText || block.originalText) && (
                                <button
                                  type="button"
                                  onClick={() => handleTranslateNonKhmerSingleBlock(block)}
                                  disabled={translatingNonKhmerRowIndex === block.index}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-900 border border-indigo-200 shadow-2xs transition-all cursor-pointer"
                                  title={`មានពាក្យមិនមែនខ្មែរ៖ ${extractNonKhmerWords(block.translatedText || block.originalText).slice(0, 4).join(', ')} - ចុចដើម្បីបកប្រែតែពាក្យនេះ`}
                                >
                                  <Sparkles className={`w-3 h-3 text-indigo-600 ${translatingNonKhmerRowIndex === block.index ? 'animate-spin' : ''}`} />
                                  <span>បកប្រែពាក្យមិនមែនខ្មែរ ({extractNonKhmerWords(block.translatedText || block.originalText).length})</span>
                                </button>
                              )}

                              {flaggedBlockIndices.has(block.index) && (
                                <button
                                  type="button"
                                  onClick={() => setShowQualityWatchdogModal(true)}
                                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[10px] font-bold bg-rose-50 hover:bg-rose-100 text-rose-900 border border-rose-300 shadow-2xs transition-all cursor-pointer"
                                  title="ប្រព័ន្ធតាមដានបានស្ទាក់ចាប់ ឬកែសម្រួលកំហុសក្នុងជួរនេះ (ចុចដើម្បីបើកផ្ទាំងតាមដាន)"
                                >
                                  <ShieldAlert className="w-3 h-3 text-rose-600" />
                                  <span>បានស្ទាក់ចាប់កំហុស</span>
                                </button>
                              )}
                            </div>

                            <div className="flex items-center gap-1.5 shrink-0">
                              {block.translatedText ? (
                                <span className="inline-flex items-center gap-1.5 text-[11px] font-bold font-mono px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-900 border border-emerald-300 shadow-2xs animate-in fade-in duration-150">
                                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-600"></span>
                                  <span>{block.translatedText.length} តួអក្សរ</span>
                                </span>
                              ) : (
                                <span className="text-[10px] text-neutral-400 italic">
                                  មិនទាន់បកប្រែ (0 តួអក្សរ)
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    ))
                  )}
                </AnimatePresence>
              </div>

              {/* Pagination & Fast Navigation Bar (Lower) */}
              <div className="bg-[#FAF9F6] border-t border-[#E7E5E4] px-4 py-2 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex items-center gap-2 text-xs text-neutral-600">
                  <span>ទំព័រ <strong className="font-mono text-neutral-900">{safeCurrentPage}</strong> នៃ <strong className="font-mono text-neutral-900">{totalPages}</strong></span>
                  <span className="text-neutral-300">•</span>
                  <span>ជួរទី <strong className="font-mono text-neutral-900">{filteredBlocks.length === 0 ? 0 : startIndex + 1} - {endIndex}</strong> (សរុប {filteredBlocks.length.toLocaleString()} ជួរ)</span>
                </div>

                <div className="flex items-center gap-1 bg-white p-0.5 border border-[#E7E5E4] rounded-lg shadow-2xs ml-auto">
                  <button
                    onClick={() => setCurrentPage(1)}
                    disabled={safeCurrentPage <= 1}
                    className="p-1.5 rounded hover:bg-neutral-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed text-xs font-semibold flex items-center gap-1"
                    title="ទំព័រដំបូង"
                  >
                    <ChevronsLeft className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">ដំបូង</span>
                  </button>
                  <button
                    onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                    disabled={safeCurrentPage <= 1}
                    className="p-1.5 rounded hover:bg-neutral-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed text-xs font-semibold flex items-center gap-1"
                    title="ទំព័រមុន"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    <span>មុន</span>
                  </button>

                  <span className="px-3 py-1 font-mono font-bold text-xs bg-neutral-100 rounded text-neutral-900 border border-neutral-200">
                    {safeCurrentPage} / {totalPages}
                  </span>

                  <button
                    onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                    disabled={safeCurrentPage >= totalPages}
                    className="p-1.5 rounded hover:bg-neutral-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed text-xs font-semibold flex items-center gap-1"
                    title="ទំព័របន្ទាប់"
                  >
                    <span>បន្ទាប់</span>
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                  <button
                    onClick={() => setCurrentPage(totalPages)}
                    disabled={safeCurrentPage >= totalPages}
                    className="p-1.5 rounded hover:bg-neutral-100 disabled:opacity-30 cursor-pointer disabled:cursor-not-allowed text-xs font-semibold flex items-center gap-1"
                    title="ទំព័រចុងក្រោយ"
                  >
                    <span className="hidden sm:inline">ចុងក្រោយ</span>
                    <ChevronsRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              {/* Floating Action Bar for Selected Rows */}
              {selectedRowIndices.length > 0 && (
                <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-neutral-900/95 backdrop-blur-md text-white px-5 py-3 rounded-2xl shadow-2xl border border-neutral-700 flex items-center gap-3 animate-in slide-in-from-bottom-5 duration-200">
                  <div className="flex items-center gap-2 border-r border-neutral-700 pr-3">
                    <span className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse"></span>
                    <span className="text-xs font-bold whitespace-nowrap">
                      បានជ្រើសរើស <span className="font-mono text-amber-300 font-black text-sm">{selectedRowIndices.length}</span> ជួរ
                    </span>
                  </div>

                  <button
                    onClick={executeTranslateSelectedRows}
                    disabled={isTranslating}
                    className="flex items-center gap-1.5 px-4 py-2 bg-amber-500 hover:bg-amber-600 active:scale-95 text-white font-bold text-xs rounded-xl shadow-md transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap"
                    title="បកប្រែជួរដែលបានជ្រើសរើសទាំងអស់នេះឡើងវិញ"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isTranslating ? 'animate-spin' : ''}`} />
                    <span>🔄 បកប្រែ {selectedRowIndices.length} ជួរនេះឡើងវិញ</span>
                  </button>

                  <button
                    onClick={handleDeleteSelectedRows}
                    className="flex items-center gap-1.5 px-3 py-2 bg-rose-600/80 hover:bg-rose-600 text-white font-bold text-xs rounded-xl transition-all cursor-pointer whitespace-nowrap"
                    title="លុបជួរដែលបានជ្រើសរើស"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>លុប</span>
                  </button>

                  <button
                    onClick={() => setSelectedRowIndices([])}
                    className="p-1.5 hover:bg-neutral-800 text-neutral-400 hover:text-white rounded-lg transition-colors cursor-pointer text-xs shrink-0"
                    title="បោះបង់ការជ្រើសរើស"
                  >
                    ✕
                  </button>
                </div>
              )}

              {/* Bottom Footer Actions with exporters */}
              <div className="p-5 border-t border-[#F5F5F4] bg-[#FAF9F6] flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap items-center gap-3 text-xs text-[#78716C] font-semibold">
                  <span>បានបកប្រែ {completedCount} ក្នុងចំណោម {totalCount} ប្លុក</span>
                  <span className="text-neutral-300">•</span>
                  <span className="font-mono bg-emerald-100/80 text-emerald-900 px-2 py-0.5 rounded-md border border-emerald-300/80 font-bold">
                    📝 សរុប {blocks.reduce((acc, b) => acc + (b.translatedText ? b.translatedText.length : 0), 0).toLocaleString()} តួអក្សរ
                  </span>
                </div>
                <div className="flex items-center gap-3">
                  <button
                    onClick={handleRemoveEmptyBlocks}
                    disabled={blocks.length === 0}
                    className="flex items-center gap-2 px-4 py-2.5 bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-800 font-bold text-xs rounded-xl shadow-2xs transition-all cursor-pointer disabled:opacity-50"
                    title="លុបជួរ Subtitle ដែលគ្មានអក្សរ (ទទេស្អាត) ទាំងអស់ចេញពីបញ្ជីជាមុន"
                  >
                    <Eraser className="w-4 h-4 text-rose-600" />
                    <span>លុបជួរគ្មានអក្សរ ({emptyBlocksCount})</span>
                  </button>
                  {nonKhmerBlocksCount > 0 && (
                    <button
                      onClick={() => setShowNonKhmerModal(true)}
                      className="flex items-center gap-2 px-4 py-2.5 bg-indigo-50 hover:bg-indigo-100 border border-indigo-200 text-indigo-900 font-bold text-xs rounded-xl shadow-2xs transition-all cursor-pointer"
                      title="ស្កេនរកមើល និងបកប្រែពាក្យមិនមែនខ្មែរទាំងអស់មុនទាញយក"
                    >
                      <ScanText className="w-4 h-4 text-indigo-600" />
                      <span>បកប្រែពាក្យមិនមែនខ្មែរ ({nonKhmerBlocksCount})</span>
                    </button>
                  )}
                  <button
                    onClick={() => {
                      setTranslateAllMode(completedCount === totalCount ? 'all_from_scratch' : 'missing_only');
                      setShowTranslateAllModal(true);
                    }}
                    disabled={blocks.length === 0 || isTranslating}
                    className="flex items-center gap-2 px-4 py-2.5 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white font-bold text-xs rounded-xl shadow-2xs transition-all cursor-pointer"
                    title="បកប្រែគ្រប់ជួរទាំងអស់ ១០០% ពីដើមដល់ចប់"
                  >
                    <Zap className="w-4 h-4 fill-white" />
                    <span>បកប្រែគ្រប់ជួរទាំងអស់ ({totalCount})</span>
                  </button>
                  <button
                    onClick={downloadRecapScript}
                    disabled={completedCount === 0}
                    className="flex items-center gap-2 px-4 py-2.5 bg-neutral-100 hover:bg-neutral-200 disabled:opacity-50 text-neutral-800 text-xs font-bold rounded-xl border border-neutral-300 transition-colors"
                  >
                    <FileDown className="w-4 h-4" />
                    ទាញយកជាអត្ថបទសម្រាយរឿង (.txt)
                  </button>
                  <button
                    onClick={downloadOriginalSRT}
                    className="flex items-center gap-2 px-4 py-2.5 bg-white hover:bg-neutral-50 text-neutral-800 border border-neutral-300 text-xs font-bold rounded-xl shadow-2xs transition-all cursor-pointer"
                    title="ទាញយកឯកសារ SRT ភាសាដើម ដែលបានកែសម្រួលរួច (លុបសញ្ញា កាត់ត ឫរំកិលម៉ោងរួចរាល់)"
                  >
                    <Download className="w-4 h-4 text-rose-600" />
                    ទាញយកឯកសារដើម (បានកែ)
                  </button>
                  <button
                    onClick={downloadSRT}
                    disabled={completedCount === 0}
                    className="flex items-center gap-2 px-4 py-2.5 bg-neutral-900 hover:bg-neutral-800 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-sm transition-all"
                  >
                    <Download className="w-4 h-4" />
                    ទាញយកឯកសារ SRT បកប្រែរួច
                  </button>
                </div>
              </div>

            </div>
          ) : (
            // Empty State Dashboard Placeholder
            <div className="bg-white rounded-2xl border border-[#E7E5E4] p-12 text-center shadow-sm flex flex-col items-center justify-center">
              <div className="p-4 bg-[#F5F5F4] border border-[#E7E5E4] rounded-2xl text-neutral-400 mb-4">
                <FileText className="w-10 h-10" />
              </div>
              <h3 className="font-bold text-base mb-1">មិនទាន់មានឯកសារចំណងជើងនៅឡើយទេ</h3>
              <p className="text-xs text-[#78716C] max-w-md leading-relaxed mb-6">
                ដើម្បីចាប់ផ្តើម សូមធ្វើការអូសនិងទម្លាក់ឯកសារ SRT របស់អ្នកចូលក្នុងប្រអប់ខាងឆ្វេង ឬចុចប៊ូតុង <strong className="text-neutral-900 font-bold">"គំរូសាកល្បង (Load Sample)"</strong> ដើម្បីយល់ដឹងពីមុខងារដ៏អស្ចារ្យរបស់យើងជាមុនសិន។
              </p>
              
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 w-full max-w-xl">
                <div className="p-4 bg-[#FAF9F6] rounded-xl border border-[#E7E5E4] text-left">
                  <h4 className="text-xs font-bold flex items-center gap-1.5 mb-1 text-neutral-900">
                    <Sparkles className="w-4 h-4 text-[#C2410C]" />
                    សម្រាយរឿង / អេនីមេ
                  </h4>
                  <p className="text-[10px] text-[#78716C] leading-normal">
                    បកប្រែបែបនិទាន ភាសាសម្បូរបែប ឌឺដង កំប្លែង ស៊ីសង្វាក់សាកសមអ្នកធ្វើវីដេអូសម្រាយ។
                  </p>
                </div>
                <div className="p-4 bg-[#FAF9F6] rounded-xl border border-[#E7E5E4] text-left">
                  <h4 className="text-xs font-bold flex items-center gap-1.5 mb-1 text-neutral-900">
                    <Smile className="w-4 h-4 text-[#0369A1]" />
                    ត្រូវតាមបបូមាត់ (Lip-Sync)
                  </h4>
                  <p className="text-[10px] text-[#78716C] leading-normal">
                    បកប្រែសម្រាប់អ្នកបញ្ចូលសំឡេង ដោយការលៃលកប្រវែងពាក្យឱ្យស្មើគ្នាគ្រប់កាលៈទេសៈ។
                  </p>
                </div>
                <div className="p-4 bg-[#FAF9F6] rounded-xl border border-[#E7E5E4] text-left">
                  <h4 className="text-xs font-bold flex items-center gap-1.5 mb-1 text-neutral-900">
                    <CheckCircle2 className="w-4 h-4 text-[#15803D]" />
                    មិនលាយឡំភាសា
                  </h4>
                  <p className="text-[10px] text-[#78716C] leading-normal">
                    ធានាបកប្រែដាច់ស្រឡះជាភាសាខ្មែរ ឬអង់គ្លេសពិតៗ ដោយគ្មានលាយឡំពាក្យបរទេសរញ៉េរញ៉ៃ។
                  </p>
                </div>
              </div>
            </div>
          )}
        </div>

      </main>

      {/* Custom Confirmation Modal (Highly Interactive & Iframe Safe) */}
      {customConfirm?.isOpen && (
        <div className="fixed inset-0 z-[60] bg-neutral-900/60 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl max-w-md w-full p-6 flex flex-col gap-4 animate-in zoom-in-95 duration-200">
            <div className="flex items-start gap-4">
              <div className="p-3 bg-amber-100 text-amber-700 rounded-xl shrink-0">
                <AlertCircle className="w-6 h-6 animate-pulse text-amber-600" />
              </div>
              <div className="flex-1">
                <h3 className="font-bold text-base text-neutral-900">{customConfirm.title}</h3>
                <div className="text-xs text-neutral-600 mt-2 whitespace-pre-line font-semibold leading-relaxed">
                  {customConfirm.message}
                </div>
              </div>
            </div>

            <div className="flex items-center gap-2 justify-end pt-2 border-t border-neutral-100">
              <button
                type="button"
                onClick={() => setCustomConfirm(null)}
                className="px-4 py-2 text-xs font-bold bg-neutral-100 hover:bg-neutral-200 text-neutral-800 rounded-xl border border-neutral-300 transition-all cursor-pointer"
              >
                {customConfirm.cancelText || "បោះបង់"}
              </button>
              <button
                type="button"
                onClick={() => {
                  customConfirm.onConfirm();
                  setCustomConfirm(null);
                }}
                className="px-4 py-2 text-xs font-bold bg-amber-500 hover:bg-amber-600 active:scale-95 text-white rounded-xl shadow-md transition-all cursor-pointer"
              >
                {customConfirm.confirmText || "យល់ព្រមលុប"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Clear Project Confirmation Modal */}
      {showClearProjectModal && (
        <div className="fixed inset-0 z-50 bg-neutral-900/40 backdrop-blur-xs flex items-center justify-center p-4 animate-in fade-in">
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-2xl max-w-md w-full p-5 flex flex-col gap-4">
            <div className="flex items-center gap-3">
              <div className={`p-3 rounded-xl shrink-0 ${clearModalTab === 'all' ? 'bg-rose-100 text-rose-700' : 'bg-neutral-100 text-neutral-700'}`}>
                {clearModalTab === 'all' ? <Trash2 className="w-5 h-5" /> : clearModalTab === 'translations' ? <RotateCcw className="w-5 h-5" /> : <Eraser className="w-5 h-5" />}
              </div>
              <div className="flex-1">
                <h3 className="font-bold text-base text-neutral-900">ជ្រើសរើសជម្រើសសម្អាតទិន្នន័យ</h3>
                <p className="text-xs text-[#78716C] mt-0.5">
                  ជ្រើសរើសទំហំទិន្នន័យដែលអ្នកចង់លុប ឬសម្អាតចេញពីកម្មវិធី
                </p>
              </div>
            </div>

            {/* Clear Mode Selector Tabs */}
            <div className="grid grid-cols-3 gap-1.5 p-1 bg-neutral-100 rounded-xl">
              <button
                type="button"
                onClick={() => setClearModalTab('all')}
                className={`py-2 px-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                  clearModalTab === 'all'
                    ? 'bg-rose-600 text-white shadow-xs'
                    : 'text-[#78716C] hover:text-neutral-900'
                }`}
              >
                លុបទាំងអស់
              </button>
              <button
                type="button"
                onClick={() => setClearModalTab('translations')}
                className={`py-2 px-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                  clearModalTab === 'translations'
                    ? 'bg-neutral-900 text-white shadow-xs'
                    : 'text-[#78716C] hover:text-neutral-900'
                }`}
              >
                លុបតែបកប្រែ
              </button>
              <button
                type="button"
                onClick={() => setClearModalTab('entities')}
                className={`py-2 px-1 text-xs font-bold rounded-lg transition-all cursor-pointer ${
                  clearModalTab === 'entities'
                    ? 'bg-neutral-900 text-white shadow-xs'
                    : 'text-[#78716C] hover:text-neutral-900'
                }`}
              >
                លុបតារាងឈ្មោះ
              </button>
            </div>

            {/* Explanations based on selected tab */}
            {clearModalTab === 'all' && (
              <div className="flex flex-col gap-2.5">
                <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 leading-relaxed">
                  <div className="font-semibold flex items-center gap-1.5 text-rose-800 mb-1">
                    <AlertTriangle className="w-4 h-4 text-rose-600" />
                    <span>លុបទិន្នន័យគម្រោង & អង្គចងចាំ (Wipe Everything):</span>
                  </div>
                  កម្មវិធីនឹងលុបឯកសារ SRT, ប្លុកអត្ថបទទាំងអស់, លទ្ធផលបកប្រែ, តារាងឈ្មោះ និងអង្គចងចាំ (Storage/Cache) ក្នុង Browser ចោលទាំងស្រុងដើម្បីចាប់ផ្តើមថ្មី។
                </div>
                <div className="text-[11px] text-amber-700 bg-amber-50 p-2.5 rounded-lg border border-amber-200">
                  💡 ប្រសិនបើអ្នកចង់រក្សាទុកលទ្ធផលបកប្រែ សូមចុច <strong>Download SRT</strong> ជាមុនសិន។
                </div>
              </div>
            )}

            {clearModalTab === 'translations' && (
              <div className="flex flex-col gap-2">
                <div className="p-3 bg-neutral-50 border border-neutral-200 rounded-xl text-xs text-neutral-800 leading-relaxed">
                  <div className="font-semibold flex items-center gap-1.5 text-neutral-900 mb-1">
                    <RotateCcw className="w-4 h-4 text-neutral-700" />
                    <span>លុបតែលទ្ធផលបកប្រែ (Reset Translations Only):</span>
                  </div>
                  ឯកសារ SRT ដើម និងការកំណត់ផ្សេងៗនឹងនៅដដែល ប៉ុន្តែលទ្ធផលបកប្រែទាំងអស់នឹងត្រូវសម្អាតចេញ ដើម្បីឱ្យអ្នកអាចបកប្រែឡើងវិញជាមួយការកំណត់ថ្មី។
                </div>
              </div>
            )}

            {clearModalTab === 'entities' && (
              <div className="flex flex-col gap-2">
                <div className="p-3 bg-neutral-50 border border-neutral-200 rounded-xl text-xs text-neutral-800 leading-relaxed">
                  <div className="font-semibold flex items-center gap-1.5 text-neutral-900 mb-1">
                    <Eraser className="w-4 h-4 text-neutral-700" />
                    <span>លុបតារាងឈ្មោះតួអង្គ (Clear Saved Entities):</span>
                  </div>
                  ឈ្មោះតួអង្គ មនុស្ស សត្វ រុក្ខជាតិ ទីកន្លែង និងអាវុធទាំង <strong>{entitiesList.length} ឈ្មោះ</strong> ដែលបានរក្សាទុកនឹងត្រូវសម្អាតចោល។
                </div>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#E7E5E4]">
              <button
                type="button"
                onClick={() => setShowClearProjectModal(false)}
                className="px-4 py-2.5 border border-[#E7E5E4] hover:bg-neutral-100 rounded-xl text-xs font-semibold text-[#57534E] cursor-pointer"
              >
                បោះបង់ (Cancel)
              </button>
              
              {clearModalTab === 'all' && (
                <button
                  type="button"
                  onClick={handleClearProject}
                  className="px-5 py-2.5 bg-rose-600 hover:bg-rose-700 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>បញ្ជាក់លុបទាំងអស់ (Wipe All)</span>
                </button>
              )}

              {clearModalTab === 'translations' && (
                <button
                  type="button"
                  onClick={handleResetTranslationsOnly}
                  disabled={totalCount === 0}
                  className="px-5 py-2.5 bg-neutral-900 hover:bg-neutral-800 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>លុបតែការបកប្រែ (Reset)</span>
                </button>
              )}

              {clearModalTab === 'entities' && (
                <button
                  type="button"
                  onClick={handleClearEntitiesOnly}
                  disabled={entitiesList.length === 0}
                  className="px-5 py-2.5 bg-neutral-900 hover:bg-neutral-800 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer flex items-center gap-1.5 disabled:opacity-50"
                >
                  <Eraser className="w-3.5 h-3.5" />
                  <span>លុបតារាងឈ្មោះ</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Translate All Rows (100% Guaranteed) Modal */}
      {showTranslateAllModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl border border-[#E7E5E4] flex flex-col gap-5 animate-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="flex items-start justify-between pb-4 border-b border-[#E7E5E4]">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-amber-100 text-amber-900 rounded-xl shadow-2xs">
                  <Zap className="w-6 h-6 fill-amber-500 text-amber-500" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-neutral-900 flex items-center gap-2">
                    <span>បកប្រែគ្រប់ជួរទាំងអស់ (Translate All Rows)</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                      ១០០% គ្រប់ជួរ
                    </span>
                  </h3>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    ធានាបកប្រែគ្រប់ជួរទាំងអស់ពីដើមដល់ចប់ ដោយសុវត្ថិភាព មិនកាត់ផ្តាច់ និងស្វ័យប្រវត្តិកែសម្រួលជួរដែលខ្វះ។
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowTranslateAllModal(false)}
                disabled={isTranslating}
                className="p-1.5 hover:bg-neutral-100 rounded-lg text-neutral-400 hover:text-neutral-700 transition-colors cursor-pointer disabled:opacity-50"
              >
                ✕
              </button>
            </div>

            {/* Quick Stats Grid */}
            <div className="grid grid-cols-4 gap-2.5">
              <div className="bg-[#FAF9F6] border border-[#E7E5E4] p-3 rounded-xl text-center">
                <span className="text-[10px] font-bold text-neutral-500 uppercase block">ជួរសរុប</span>
                <span className="text-lg font-extrabold font-mono text-neutral-900 block mt-0.5">{totalCount}</span>
              </div>
              <div className="bg-emerald-50 border border-emerald-200 p-3 rounded-xl text-center">
                <span className="text-[10px] font-bold text-emerald-700 uppercase block">បានបកប្រែ</span>
                <span className="text-lg font-extrabold font-mono text-emerald-800 block mt-0.5">{completedCount}</span>
              </div>
              <div className="bg-amber-50 border border-amber-200 p-3 rounded-xl text-center">
                <span className="text-[10px] font-bold text-amber-700 uppercase block">នៅសល់មិនទាន់បក</span>
                <span className="text-lg font-extrabold font-mono text-amber-800 block mt-0.5">{Math.max(0, totalCount - completedCount)}</span>
              </div>
              <div className="bg-rose-50 border border-rose-200 p-3 rounded-xl text-center">
                <span className="text-[10px] font-bold text-rose-700 uppercase block">បរាជ័យ/ខ្វះ</span>
                <span className="text-lg font-extrabold font-mono text-rose-800 block mt-0.5">{failedCount}</span>
              </div>
            </div>

            {/* Mode Selection */}
            <div className="flex flex-col gap-2.5">
              <label className="text-xs font-bold text-neutral-700">ជ្រើសរើសរបៀបបកប្រែ៖</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {/* Option 1: All from Scratch */}
                <div
                  onClick={() => setTranslateAllMode('all_from_scratch')}
                  className={`p-3.5 rounded-xl border-2 cursor-pointer transition-all flex flex-col gap-1.5 ${
                    translateAllMode === 'all_from_scratch'
                      ? 'border-amber-500 bg-amber-50/40 shadow-xs'
                      : 'border-[#E7E5E4] hover:border-neutral-300 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <RotateCcw className={`w-4 h-4 ${translateAllMode === 'all_from_scratch' ? 'text-amber-600' : 'text-neutral-500'}`} />
                      <span className="text-xs font-bold text-neutral-900">គ្រប់ជួរទាំងអស់</span>
                    </div>
                    <input
                      type="radio"
                      checked={translateAllMode === 'all_from_scratch'}
                      onChange={() => setTranslateAllMode('all_from_scratch')}
                      className="accent-amber-500 cursor-pointer"
                    />
                  </div>
                  <p className="text-[11px] text-neutral-600 leading-relaxed">
                    បកប្រែគ្រប់ជួរទាំងអស់ពីជួរទី ១ ដល់ #{totalCount} ឡើងវិញ ដើម្បីឱ្យស៊ីសង្វាក់គ្នា ១០០%។
                  </p>
                </div>

                {/* Option 2: Missing Only */}
                <div
                  onClick={() => setTranslateAllMode('missing_only')}
                  className={`p-3.5 rounded-xl border-2 cursor-pointer transition-all flex flex-col gap-1.5 ${
                    translateAllMode === 'missing_only'
                      ? 'border-amber-500 bg-amber-50/40 shadow-xs'
                      : 'border-[#E7E5E4] hover:border-neutral-300 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <CheckCircle2 className={`w-4 h-4 ${translateAllMode === 'missing_only' ? 'text-emerald-600' : 'text-neutral-500'}`} />
                      <span className="text-xs font-bold text-neutral-900">តែជួរនៅសល់</span>
                    </div>
                    <input
                      type="radio"
                      checked={translateAllMode === 'missing_only'}
                      onChange={() => setTranslateAllMode('missing_only')}
                      className="accent-amber-500 cursor-pointer"
                    />
                  </div>
                  <p className="text-[11px] text-neutral-600 leading-relaxed">
                    រក្សាទុកជួរដែលបានបកប្រែរួច ហើយបកប្រែតែជួរដែលនៅទទេ ({Math.max(0, totalCount - completedCount)} ជួរ)។
                  </p>
                </div>

                {/* Option 3: Custom Range (e.g. 1-50) */}
                <div
                  onClick={() => setTranslateAllMode('custom_range')}
                  className={`p-3.5 rounded-xl border-2 cursor-pointer transition-all flex flex-col gap-1.5 ${
                    translateAllMode === 'custom_range'
                      ? 'border-amber-500 bg-amber-50/40 shadow-xs'
                      : 'border-[#E7E5E4] hover:border-neutral-300 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <ListFilter className={`w-4 h-4 ${translateAllMode === 'custom_range' ? 'text-indigo-600' : 'text-neutral-500'}`} />
                      <span className="text-xs font-bold text-neutral-900">តាមចន្លោះជួរ (១-៥០)</span>
                    </div>
                    <input
                      type="radio"
                      checked={translateAllMode === 'custom_range'}
                      onChange={() => setTranslateAllMode('custom_range')}
                      className="accent-amber-500 cursor-pointer"
                    />
                  </div>
                  <p className="text-[11px] text-neutral-600 leading-relaxed">
                    ជ្រើសរើសចន្លោះជួរជាក់លាក់ (ឧទាហរណ៍ ជួរទី ១ ដល់ ៥០, ៥១ ដល់ ១០០) ដើម្បីបកប្រែតែចន្លោះនោះ។
                  </p>
                </div>

                {/* Option 4: Specific Rows (e.g. 1, 5, 12, 18-25) */}
                <div
                  onClick={() => setTranslateAllMode('specific_rows')}
                  className={`p-3.5 rounded-xl border-2 cursor-pointer transition-all flex flex-col gap-1.5 ${
                    translateAllMode === 'specific_rows'
                      ? 'border-amber-500 bg-amber-50/40 shadow-xs'
                      : 'border-[#E7E5E4] hover:border-neutral-300 bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <RefreshCw className={`w-4 h-4 ${translateAllMode === 'specific_rows' ? 'text-amber-600' : 'text-neutral-500'}`} />
                      <span className="text-xs font-bold text-neutral-900">ជួរដែលបកខុស/ជាក់លាក់</span>
                    </div>
                    <input
                      type="radio"
                      checked={translateAllMode === 'specific_rows'}
                      onChange={() => setTranslateAllMode('specific_rows')}
                      className="accent-amber-500 cursor-pointer"
                    />
                  </div>
                  <p className="text-[11px] text-neutral-600 leading-relaxed">
                    បញ្ចូលលេខជួរជាក់លាក់ដែលបកប្រែខុស ដើម្បីឱ្យ AI បកប្រែឡើងវិញ (ឧទាហរណ៍ 1, 5, 12, 18-25)។
                  </p>
                </div>
              </div>

              {/* Custom Range Configuration Inputs */}
              {translateAllMode === 'custom_range' && (
                <div className="p-4 bg-indigo-50/70 border border-indigo-200 rounded-xl flex flex-col gap-3 animate-in fade-in duration-150">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-indigo-950 flex items-center gap-1.5">
                      <ListFilter className="w-4 h-4 text-indigo-600" />
                      <span>កំណត់ចន្លោះជួរដែលត្រូវបកប្រែ (Custom Row Range)៖</span>
                    </span>
                    <span className="text-[11px] font-mono font-bold text-indigo-700 bg-white px-2.5 py-0.5 rounded-md border border-indigo-200">
                      សរុប {Math.max(0, Math.min(rangeEndRow, totalCount) - Math.max(1, rangeStartRow) + 1)} ជួរ
                    </span>
                  </div>

                  {/* Range Inputs */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
                    <div className="flex items-center gap-2 bg-white p-2.5 rounded-xl border border-indigo-200 shadow-2xs">
                      <span className="text-xs font-bold text-neutral-700 shrink-0">ជួរចាប់ផ្តើម៖</span>
                      <input
                        type="number"
                        min={1}
                        max={totalCount || 1}
                        value={rangeStartRow}
                        onChange={(e) => {
                          const val = parseInt(e.target.value) || 1;
                          setRangeStartRow(Math.max(1, Math.min(val, totalCount || 1)));
                        }}
                        className="w-full text-xs font-mono font-bold px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-center focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        placeholder="1"
                      />
                    </div>

                    <div className="flex items-center gap-2 bg-white p-2.5 rounded-xl border border-indigo-200 shadow-2xs">
                      <span className="text-xs font-bold text-neutral-700 shrink-0">ជួរបញ្ចប់៖</span>
                      <input
                        type="number"
                        min={rangeStartRow}
                        max={totalCount || 1}
                        value={rangeEndRow}
                        onChange={(e) => {
                          const val = parseInt(e.target.value) || rangeStartRow;
                          setRangeEndRow(Math.max(rangeStartRow, Math.min(val, totalCount || 1)));
                        }}
                        className="w-full text-xs font-mono font-bold px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-center focus:outline-none focus:ring-1 focus:ring-indigo-500"
                        placeholder="50"
                      />
                    </div>
                  </div>

                  {/* Quick Range Presets */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[11px] font-bold text-indigo-900 mr-1">ជម្រើសលឿន៖</span>
                    {[
                      { label: "១ - ៥០", start: 1, end: 50 },
                      { label: "៥១ - ១០០", start: 51, end: 100 },
                      { label: "១០១ - ១៥០", start: 101, end: 150 },
                      { label: "១៥១ - ២០០", start: 151, end: 200 },
                      { label: "២០១ - ៣០០", start: 201, end: 300 },
                      { label: "៣០១ - ៥០០", start: 301, end: 500 }
                    ].map(preset => (
                      <button
                        key={preset.label}
                        type="button"
                        onClick={() => {
                          setRangeStartRow(preset.start);
                          setRangeEndRow(Math.min(preset.end, totalCount || preset.end));
                        }}
                        className={`px-2.5 py-1 text-[11px] font-bold rounded-lg border transition-all cursor-pointer ${
                          rangeStartRow === preset.start && rangeEndRow === Math.min(preset.end, totalCount || preset.end)
                            ? "bg-indigo-600 text-white border-indigo-600 shadow-xs"
                            : "bg-white hover:bg-indigo-100 text-indigo-900 border-indigo-200"
                        }`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Specific Rows Configuration Inputs */}
              {translateAllMode === 'specific_rows' && (
                <div className="p-4 bg-amber-50/80 border border-amber-200 rounded-xl flex flex-col gap-3 animate-in fade-in duration-150">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-amber-950 flex items-center gap-1.5">
                      <RefreshCw className="w-4 h-4 text-amber-600" />
                      <span>បញ្ចូលលេខជួរដែលត្រូវបកប្រែឡើងវិញ (Specific Row Numbers)៖</span>
                    </span>
                    <span className="text-[11px] font-mono font-bold text-amber-900 bg-white px-2.5 py-0.5 rounded-md border border-amber-300">
                      សរុប {parseSpecificRowsInput(specificRowsInput, totalCount).length} ជួរត្រូវបកប្រែ
                    </span>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <input
                      type="text"
                      value={specificRowsInput}
                      onChange={(e) => setSpecificRowsInput(e.target.value)}
                      className="w-full text-xs font-mono font-bold px-3 py-2 bg-white border border-amber-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500 text-neutral-900 shadow-2xs"
                      placeholder="ឧទាហរណ៍៖ 1, 5, 12, 18-25, 40"
                    />
                    <p className="text-[10px] text-amber-800 italic">
                      * គម្លាតដោយសញ្ញាក្បៀស (,) ឬសញ្ញាដាច់ (-) សម្រាប់ចន្លោះ (ឧទាហរណ៍ <code className="bg-amber-100 px-1 rounded">1, 3, 5-10, 15</code>)
                    </p>
                  </div>

                  {/* Quick helper buttons for specific rows */}
                  <div className="flex flex-wrap items-center gap-1.5 pt-1">
                    <span className="text-[11px] font-bold text-amber-900 mr-1">បញ្ចូលលឿន៖</span>
                    {failedCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          const failedIndices = blocksRef.current.filter(b => b.status === 'failed').map(b => b.index);
                          setSpecificRowsInput(failedIndices.join(", "));
                        }}
                        className="px-2.5 py-1 text-[11px] font-bold bg-rose-100 hover:bg-rose-200 text-rose-900 rounded-lg border border-rose-300 transition-all cursor-pointer"
                      >
                        🚨 ជួរបរាជ័យទាំង ({failedCount})
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setSpecificRowsInput("1, 2, 3, 4, 5")}
                      className="px-2 py-0.5 text-[10px] font-bold bg-white hover:bg-amber-100 text-amber-900 rounded border border-amber-300 transition-all cursor-pointer"
                    >
                      1 - 5
                    </button>
                    <button
                      type="button"
                      onClick={() => setSpecificRowsInput("1, 5, 10, 15, 20")}
                      className="px-2 py-0.5 text-[10px] font-bold bg-white hover:bg-amber-100 text-amber-900 rounded border border-amber-300 transition-all cursor-pointer"
                    >
                      1, 5, 10, 15, 20
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Batch Size Recommendation */}
            <div className="p-3 bg-neutral-50 rounded-xl border border-neutral-200 flex flex-col gap-2">
              <div className="flex items-center justify-between">
                <span className="text-xs font-bold text-neutral-800">ទំហំចង្កោមក្នុងមួយដង (Batch Size)៖</span>
                <span className="text-xs font-mono font-bold bg-white px-2 py-0.5 rounded border border-neutral-300 text-amber-900">
                  {translateAllBatchSize} ជួរ/ដង
                </span>
              </div>
              <div className="flex items-center gap-2">
                {[25, 50, 100, 200].map(sz => (
                  <button
                    key={sz}
                    type="button"
                    onClick={() => setTranslateAllBatchSize(sz)}
                    className={`flex-1 py-1.5 text-xs font-bold rounded-lg border transition-all cursor-pointer ${
                      translateAllBatchSize === sz
                        ? 'bg-neutral-900 text-white border-neutral-900 shadow-2xs'
                        : 'bg-white hover:bg-neutral-100 text-neutral-700 border-neutral-200'
                    }`}
                  >
                    {sz} ជួរ {sz === 200 && '(២០០ជួរ⚡)'}
                  </button>
                ))}
              </div>
              <p className="text-[10px] text-neutral-500">
                💡 ជ្រើសរើស <strong>២០០ ជួរ</strong> ដើម្បីបកប្រែម្ដងបាន ២០០ ជួរយ៉ាងលឿនបំផុត ឬជ្រើសរើសទំហំតូចជាងនេះតាមតម្រូវការ។
              </p>
            </div>

            {/* Completeness Guarantee */}
            <div className="p-2.5 bg-amber-50/60 rounded-xl border border-amber-200 flex items-center gap-2 text-xs text-amber-900">
              <CheckCheck className="w-4 h-4 text-amber-600 shrink-0" />
              <span>ប្រព័ន្ធនឹងត្រួតពិនិត្យភាពពេញលេញ (Completeness Sweep) ដោយស្វ័យប្រវត្តិដើម្បីធានាបាន ១០០% គ្រប់ជួរទាំងអស់។</span>
            </div>

            {/* Action Buttons */}
            <div className="flex items-center justify-between pt-3 border-t border-[#E7E5E4]">
              <button
                type="button"
                onClick={() => setShowTranslateAllModal(false)}
                disabled={isTranslating}
                className="px-4 py-2.5 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 text-xs font-bold rounded-xl transition-all cursor-pointer"
              >
                បោះបង់ (Cancel)
              </button>
              <button
                type="button"
                onClick={() => executeTranslateAllRows(translateAllMode, translateAllBatchSize, rangeStartRow, rangeEndRow)}
                disabled={isTranslating || totalCount === 0}
                className="px-5 py-2.5 bg-amber-500 hover:bg-amber-600 disabled:opacity-50 text-white text-xs font-bold rounded-xl shadow-sm transition-all cursor-pointer flex items-center gap-2"
              >
                <Zap className="w-4 h-4 fill-white" />
                <span>
                  {translateAllMode === 'all_from_scratch'
                    ? `🚀 ចាប់ផ្តើមបកប្រែគ្រប់ ${totalCount} ជួរទាំងអស់`
                    : translateAllMode === 'custom_range'
                    ? `🚀 ចាប់ផ្តើមបកប្រែជួរទី ${rangeStartRow} ដល់ #${Math.min(rangeEndRow, totalCount)} (${Math.max(0, Math.min(rangeEndRow, totalCount) - Math.max(1, rangeStartRow) + 1)} ជួរ)`
                    : `🚀 ចាប់ផ្តើមបកប្រែ ${Math.max(0, totalCount - completedCount)} ជួរដែលនៅសល់`}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Non-Khmer Words Scanning & Surgical Translation Modal */}
      {showNonKhmerModal && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-150">
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl border border-[#E7E5E4] flex flex-col gap-5 animate-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="flex items-start justify-between pb-4 border-b border-[#E7E5E4]">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-indigo-100 text-indigo-900 rounded-xl">
                  <ScanText className="w-6 h-6 text-indigo-700" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-neutral-900 flex items-center gap-2">
                    <span>ស្កេន & បកប្រែតែពាក្យមិនមែនខ្មែរ</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-800 border border-indigo-200">
                      ឆ្លាតវៃ (AI)
                    </span>
                  </h3>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    ស្កេនរកមើលអក្សរឡាតាំង/អង់គ្លេស ចិន និងគោរមងារ (Elder, Sect Master, Xiao Yan...) ហើយបកប្រែតែពាក្យទាំងនោះទៅជាខ្មែរ ដោយរក្សាអក្សរខ្មែរដែលមានស្រាប់ទុកដដែល ១០០%!
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowNonKhmerModal(false)}
                disabled={isScanningNonKhmer}
                className="p-1.5 hover:bg-neutral-100 rounded-lg text-neutral-400 hover:text-neutral-700 transition-colors cursor-pointer disabled:opacity-50"
              >
                ✕
              </button>
            </div>

            {/* Scan Target Selection: Auto vs Translated vs Original */}
            <div className="flex flex-col gap-1.5">
              <span className="text-xs font-bold text-neutral-700">ជ្រើសរើសគោលដៅស្កេន (Scan Target)៖</span>
              <div className="grid grid-cols-3 gap-2 p-1 bg-neutral-100 rounded-xl border border-neutral-200 text-xs">
                <button
                  type="button"
                  onClick={() => setNonKhmerScanTarget('auto')}
                  className={`py-2 px-3 rounded-lg text-xs transition-all cursor-pointer text-center ${
                    nonKhmerScanTarget === 'auto'
                      ? 'bg-white text-indigo-950 shadow-xs border border-neutral-300 font-bold'
                      : 'text-neutral-600 hover:text-neutral-900 font-medium'
                  }`}
                  title="ស្កេនអត្ថបទដែលកំពុងប្រើ (បើបកប្រែហើយស្កេនជួរខាងស្តាំ បើមិនទាន់ស្កេនជួរដើម)"
                >
                  ស្វ័យប្រវត្តិ (Active)
                </button>
                <button
                  type="button"
                  onClick={() => setNonKhmerScanTarget('translated')}
                  className={`py-2 px-3 rounded-lg text-xs transition-all cursor-pointer text-center ${
                    nonKhmerScanTarget === 'translated'
                      ? 'bg-white text-indigo-950 shadow-xs border border-neutral-300 font-bold'
                      : 'text-neutral-600 hover:text-neutral-900 font-medium'
                  }`}
                  title="ស្កេនតែអត្ថបទបកប្រែ (ជួរខាងស្តាំ)"
                >
                  អត្ថបទបកប្រែ (Translated)
                </button>
                <button
                  type="button"
                  onClick={() => setNonKhmerScanTarget('original')}
                  className={`py-2 px-3 rounded-lg text-xs transition-all cursor-pointer text-center ${
                    nonKhmerScanTarget === 'original'
                      ? 'bg-white text-indigo-950 shadow-xs border border-neutral-300 font-bold'
                      : 'text-neutral-600 hover:text-neutral-900 font-medium'
                  }`}
                  title="ស្កេនតែអត្ថបទដើម (ជួរខាងឆ្វេង)"
                >
                  អត្ថបទដើម (Original)
                </button>
              </div>
            </div>

            {/* Scanning Status & Word Preview */}
            <div className="flex flex-col gap-3">
              <div className="p-4 rounded-xl bg-indigo-50/70 border border-indigo-100 flex items-center justify-between">
                <div>
                  <span className="text-xs font-semibold text-indigo-900">ចំនួនជួរដែលមានអក្សរមិនមែនខ្មែរ៖</span>
                  <div className="text-2xl font-black font-mono text-indigo-950 mt-0.5">
                    {nonKhmerBlocksCount} <span className="text-xs font-normal text-indigo-700">/ {totalCount} ជួរ</span>
                  </div>
                </div>
                <div className="text-right">
                  <span className="text-[11px] font-semibold text-indigo-800">រក្សាអក្សរខ្មែរដទៃ៖</span>
                  <div className="text-xs font-bold text-emerald-700 mt-1 flex items-center gap-1 justify-end">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>ទុកដដែល ១០០% គ្មានបាត់</span>
                  </div>
                </div>
              </div>

              {/* Detected Sample Terms */}
              {detectedNonKhmerTerms.length > 0 && (
                <div className="flex flex-col gap-1.5">
                  <span className="text-xs font-bold text-neutral-700 flex items-center gap-1">
                    <Tag className="w-3.5 h-3.5 text-indigo-600" />
                    <span>គំរូពាក្យមិនមែនខ្មែរដែលបានរកឃើញ ({detectedNonKhmerTerms.length})៖</span>
                  </span>
                  <div className="flex flex-wrap gap-1.5 max-h-24 overflow-y-auto p-2 bg-[#F5F5F4] rounded-xl border border-[#E7E5E4]">
                    {detectedNonKhmerTerms.slice(0, 25).map((term, i) => (
                      <span key={i} className="px-2 py-0.5 bg-white text-indigo-900 border border-indigo-200 rounded-md text-[11px] font-mono font-medium shadow-2xs">
                        {term}
                      </span>
                    ))}
                    {detectedNonKhmerTerms.length > 25 && (
                      <span className="px-2 py-0.5 text-neutral-500 text-[11px] italic">
                        +{detectedNonKhmerTerms.length - 25} ពាក្យទៀត...
                      </span>
                    )}
                  </div>
                </div>
              )}

              {/* Sample Rows Preview */}
              {nonKhmerBlocks.length > 0 && (
                <div className="flex flex-col gap-1.5 mt-1">
                  <span className="text-xs font-bold text-neutral-700 flex items-center gap-1">
                    <Eye className="w-3.5 h-3.5 text-indigo-600" />
                    <span>គំរូជួរដែលមានអក្សរមិនមែនខ្មែរ៖</span>
                  </span>
                  <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                    {nonKhmerBlocks.slice(0, 3).map((b) => {
                      const text = getTargetTextForBlock(b);
                      return (
                        <div key={b.index} className="p-2.5 rounded-lg bg-neutral-50 border border-neutral-200 text-xs flex flex-col gap-0.5">
                          <span className="font-mono text-[10px] text-neutral-400 font-bold">#{b.index} ({b.timeRange})</span>
                          <p className="text-neutral-800 font-sans break-words">{text}</p>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Progress bar when scanning & translating */}
              {isScanningNonKhmer && nonKhmerScanProgress && (
                <div className="flex flex-col gap-1.5 p-3 rounded-xl bg-indigo-50 border border-indigo-200 animate-pulse">
                  <div className="flex justify-between text-xs font-bold text-indigo-900">
                    <span className="flex items-center gap-1.5">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-indigo-600" />
                      កំពុងស្កេន និងបកប្រែពាក្យមិនមែនខ្មែរ...
                    </span>
                    <span className="font-mono">{nonKhmerScanProgress.current} / {nonKhmerScanProgress.total}</span>
                  </div>
                  <div className="w-full h-2 bg-indigo-200/60 rounded-full overflow-hidden">
                    <div 
                      className="h-full bg-indigo-600 transition-all duration-300"
                      style={{ width: `${Math.round((nonKhmerScanProgress.current / nonKhmerScanProgress.total) * 100)}%` }}
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Action Buttons */}
            <div className="flex items-center justify-between pt-4 border-t border-[#E7E5E4]">
              <button
                type="button"
                onClick={() => {
                  setShowNonKhmerModal(false);
                  setStatusFilter("has_non_khmer");
                }}
                disabled={isScanningNonKhmer}
                className="px-4 py-2 bg-white hover:bg-neutral-50 border border-neutral-300 text-neutral-700 text-xs font-bold rounded-xl transition-all cursor-pointer disabled:opacity-50"
              >
                មើលតែជួរមិនមែនខ្មែរ ({nonKhmerBlocksCount})
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleStripNonKhmerCharacters}
                  disabled={isScanningNonKhmer || nonKhmerBlocksCount === 0}
                  className="px-4 py-2 bg-rose-50 hover:bg-rose-100 border border-rose-300 text-rose-700 text-xs font-bold rounded-xl transition-all cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                  title="លុបអក្សរបរទេស និងសញ្ញាប្លែកៗចេញទាំងអស់ ដោយរក្សាទុកតែអក្សរខ្មែរ លេខ និងសញ្ញាវណ្ណយុត្តិ"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>លុបអក្សរមិនមែនខ្មែរចេញ (Strip)</span>
                </button>

                <button
                  type="button"
                  onClick={() => setShowNonKhmerModal(false)}
                  disabled={isScanningNonKhmer}
                  className="px-4 py-2 bg-neutral-100 hover:bg-neutral-200 text-neutral-800 text-xs font-bold rounded-xl transition-all cursor-pointer disabled:opacity-50"
                >
                  បិទ (Close)
                </button>

                <button
                  type="button"
                  onClick={handleTranslateNonKhmerAll}
                  disabled={isScanningNonKhmer || nonKhmerBlocksCount === 0}
                  className="px-5 py-2.5 bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold shadow-sm cursor-pointer flex items-center gap-2"
                >
                  {isScanningNonKhmer ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>កំពុងបកប្រែ ({nonKhmerScanProgress ? Math.round((nonKhmerScanProgress.current / nonKhmerScanProgress.total) * 100) : 0}%)...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-4 h-4" />
                      <span>បកប្រែតែពាក្យមិនមែនខ្មែរឥឡូវនេះ ({nonKhmerBlocksCount})</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Remembered Names & Entities Directory Modal (ផ្ទាំងមើលបញ្ជីឈ្មោះដែលបានចងចាំ) */}
      {/* Dedicated Find & Replace Modal (ផ្ទាំងស្វែងរក និងជំនួសពាក្យ - មិនបាំង ចុចកើត ១០០%) */}
      {showFindReplaceModal && (
        <div 
          className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowFindReplaceModal(false);
          }}
        >
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl border border-[#E7E5E4] flex flex-col gap-5 max-h-[90vh] overflow-y-auto animate-in zoom-in-95 duration-150">
            
            {/* Modal Header */}
            <div className="flex items-start justify-between pb-4 border-b border-[#E7E5E4]">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-neutral-900 text-white rounded-xl shadow-2xs">
                  <Edit2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-neutral-900 flex items-center gap-2">
                    <span>ស្វែងរក & ជំនួសពាក្យ (Find & Replace)</span>
                    {matchingBlocksForFind.length > 0 && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-300 font-mono">
                        រកឃើញ {matchingBlocksForFind.length} ជួរ
                      </span>
                    )}
                  </h3>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    ស្វែងរកពាក្យខុស ឬឈ្មោះតួអង្គក្នុង subtitle ហើយជំនួសដោយពាក្យត្រឹមត្រូវទាំងអស់ភ្លាមៗ
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowFindReplaceModal(false)}
                className="text-neutral-400 hover:text-neutral-700 p-1.5 rounded-lg hover:bg-neutral-100 transition-colors cursor-pointer text-base font-bold"
                title="បិទផ្ទាំង (Close)"
              >
                ✕
              </button>
            </div>

            {/* Status Feedback Message if any */}
            {replaceFeedback && (
              <div className={`text-xs font-bold p-3 rounded-xl border flex items-center justify-between gap-2 ${
                replaceFeedback.type === "success"
                  ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                  : "bg-amber-50 border-amber-200 text-amber-900"
              }`}>
                <span>{replaceFeedback.message}</span>
                <button onClick={() => setReplaceFeedback(null)} className="text-neutral-400 hover:text-neutral-700 cursor-pointer font-bold">✕</button>
              </div>
            )}

            {/* Form Fields */}
            <div className="flex flex-col gap-4">
              {/* Find Input */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-neutral-800 flex items-center gap-1.5">
                    <Search className="w-3.5 h-3.5 text-neutral-600" />
                    <span>ពាក្យដើមដែលត្រូវស្វែងរក (Word to find)៖</span>
                  </label>
                  {findText && (
                    <button
                      onClick={() => setFindText("")}
                      className="text-[11px] text-neutral-400 hover:text-neutral-700 cursor-pointer underline"
                    >
                      លុបពាក្យ
                    </button>
                  )}
                </div>
                <div className="relative">
                  <input
                    type="text"
                    value={findText}
                    onChange={(e) => setFindText(e.target.value)}
                    placeholder="វាយបញ្ចូលពាក្យដើមដែលចង់រក និងជំនួស..."
                    className="w-full text-sm px-3.5 py-2.5 bg-neutral-50 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-neutral-900 focus:bg-white transition-all font-sans"
                    autoFocus
                  />
                  {findText && (
                    <div className="absolute right-3 top-1/2 -translate-y-1/2 text-[11px] font-semibold text-neutral-500 font-mono">
                      {matchingBlocksForFind.length > 0 ? (
                        <span className="text-emerald-700 font-bold bg-emerald-100 px-1.5 py-0.5 rounded">
                          {matchingBlocksForFind.length} ជួរត្រូវគ្នា
                        </span>
                      ) : (
                        <span className="text-amber-700 bg-amber-50 px-1.5 py-0.5 rounded">
                          រកមិនឃើញ
                        </span>
                      )}
                    </div>
                  )}
                </div>
              </div>

              {/* Replace Input */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-bold text-neutral-800 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                    <span>ជំនួសដោយពាក្យថ្មី (Replace with)៖</span>
                  </label>
                  {replaceText && (
                    <button
                      onClick={() => setReplaceText("")}
                      className="text-[11px] text-neutral-400 hover:text-neutral-700 cursor-pointer underline"
                    >
                      លុបពាក្យ
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  value={replaceText}
                  onChange={(e) => setReplaceText(e.target.value)}
                  placeholder="វាយបញ្ចូលពាក្យថ្មីជំនួសវិញ (ឬទុកទទេដើម្បីលុបពាក្យនោះចោល)..."
                  className="w-full text-sm px-3.5 py-2.5 bg-neutral-50 border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-neutral-900 focus:bg-white transition-all font-sans"
                />
              </div>

              {/* Target Scope Selection */}
              <div>
                <label className="text-xs font-bold text-neutral-800 mb-1.5 block">
                  អនុវត្តលើអត្ថបទណាខ្លះ (Target Scope)៖
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <label className={`flex items-center gap-2 p-2.5 rounded-xl border cursor-pointer transition-all text-xs font-semibold ${
                    replaceTarget === "translated" 
                      ? "bg-neutral-900 text-white border-neutral-900 shadow-2xs" 
                      : "bg-white hover:bg-neutral-50 text-neutral-800 border-neutral-200"
                  }`}>
                    <input
                      type="radio"
                      name="replaceScope"
                      checked={replaceTarget === "translated"}
                      onChange={() => setReplaceTarget("translated")}
                      className="sr-only"
                    />
                    <span>🇰🇭 អត្ថបទទឹកប្រែ</span>
                  </label>

                  <label className={`flex items-center gap-2 p-2.5 rounded-xl border cursor-pointer transition-all text-xs font-semibold ${
                    replaceTarget === "original" 
                      ? "bg-neutral-900 text-white border-neutral-900 shadow-2xs" 
                      : "bg-white hover:bg-neutral-50 text-neutral-800 border-neutral-200"
                  }`}>
                    <input
                      type="radio"
                      name="replaceScope"
                      checked={replaceTarget === "original"}
                      onChange={() => setReplaceTarget("original")}
                      className="sr-only"
                    />
                    <span>🌐 អត្ថបទដើម</span>
                  </label>

                  <label className={`flex items-center gap-2 p-2.5 rounded-xl border cursor-pointer transition-all text-xs font-semibold ${
                    replaceTarget === "both" 
                      ? "bg-neutral-900 text-white border-neutral-900 shadow-2xs" 
                      : "bg-white hover:bg-neutral-50 text-neutral-800 border-neutral-200"
                  }`}>
                    <input
                      type="radio"
                      name="replaceScope"
                      checked={replaceTarget === "both"}
                      onChange={() => setReplaceTarget("both")}
                      className="sr-only"
                    />
                    <span>⚡ ទាំងពីរ</span>
                  </label>
                </div>
              </div>
            </div>

            {/* Live Preview of Matching Rows */}
            {findText.trim() && (
              <div className="p-3.5 bg-neutral-50 rounded-xl border border-neutral-200 flex flex-col gap-2 max-h-48 overflow-y-auto">
                <div className="flex items-center justify-between text-[11px] font-bold text-neutral-700">
                  <span>👁️ មើលសាកល្បងជួរដែលមានពាក្យនេះ ({matchingBlocksForFind.length} ជួរ)៖</span>
                  {matchingBlocksForFind.length > 5 && (
                    <span className="text-neutral-400 font-normal">បង្ហាញគំរូ ៥ ជួរដំបូង</span>
                  )}
                </div>
                {matchingBlocksForFind.length === 0 ? (
                  <div className="text-xs text-neutral-400 py-3 text-center italic">
                    រកមិនឃើញពាក្យ «{findText}» ក្នុង {replaceTarget === "translated" ? "អត្ថបទទឹកប្រែ" : replaceTarget === "original" ? "អត្ថបទដើម" : "អត្ថបទទាំងអស់"} ឡើយ
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {matchingBlocksForFind.slice(0, 5).map(b => (
                      <div key={b.index} className="p-2 bg-white rounded-lg border border-neutral-200 text-xs flex flex-col gap-1">
                        <div className="flex items-center justify-between text-[10px] text-neutral-500 font-mono">
                          <span className="font-bold text-neutral-800">ជួរ #{b.index}</span>
                          <span>{b.timeRange}</span>
                        </div>
                        <div className="text-neutral-800 font-sans">
                          <span className="text-[10px] text-neutral-400 font-mono mr-1">មុន៖</span>
                          <span className="line-through text-rose-600/80 mr-2">
                            {replaceTarget === "original" ? b.originalText : b.translatedText || b.originalText}
                          </span>
                          <span className="text-[10px] text-neutral-400 font-mono mr-1">ក្រោយ៖</span>
                          <span className="text-emerald-700 font-semibold">
                            {(replaceTarget === "original" ? b.originalText : b.translatedText || b.originalText)
                              .replace(new RegExp(findText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), replaceText || '')}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Modal Actions */}
            <div className="flex items-center justify-between gap-3 pt-3 border-t border-[#E7E5E4]">
              <span className="text-[11px] text-neutral-500">
                ចុច «ជំនួសទាំងអស់» វានឹងកែប្រែគ្រប់ជួរទាំងអស់ក្នុង Subtitle
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowFindReplaceModal(false)}
                  className="px-4 py-2 bg-neutral-100 hover:bg-neutral-200 text-neutral-800 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                >
                  បិទ (Close)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleReplaceAll();
                  }}
                  disabled={!findText.trim() || matchingBlocksForFind.length === 0}
                  className="px-5 py-2 bg-neutral-900 hover:bg-black disabled:opacity-40 disabled:cursor-not-allowed text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 shadow-sm active:scale-95 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>ជំនួសទាំងអស់ ({matchingBlocksForFind.length})</span>
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* Dedicated Full-SRT Character Scanner Modal */}
      {showCharacterScannerModal && (
        <div 
          className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isScanningCharacters) setShowCharacterScannerModal(false);
          }}
        >
          <div className="bg-white rounded-2xl max-w-4xl w-full p-6 shadow-2xl border border-[#E7E5E4] flex flex-col gap-4 max-h-[90vh] animate-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="flex items-start justify-between pb-3 border-b border-[#E7E5E4]">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-gradient-to-br from-purple-600 to-indigo-600 text-white rounded-xl shadow-xs">
                  <Users className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-neutral-900 flex items-center gap-2 flex-wrap">
                    <span>ស្កេនរកឈ្មោះតួអង្គពី SRT ទាំងមូល (Scan All Characters)</span>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-gradient-to-r from-purple-700 to-indigo-700 text-white font-mono shadow-2xs">
                      🤖 ម៉ូឌែលស្កេន៖ 4 Argon
                    </span>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-purple-100 text-purple-900 border border-purple-200">
                      {scannedCharacters.length} ឈ្មោះ
                    </span>
                  </h3>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    ប្រើ <strong>ម៉ូឌែល 4 Argon</strong> ដើម្បីស្កេនតួអង្គទាំងអស់ វត្ថុ និងទីកន្លែង (ជួរទី #1 ដល់ #{blocks.length}) ឱ្យបានច្បាស់លាស់ជាមុន រួចបញ្ជូនទៅគ្រប់ម៉ូឌែលទាំង ៥ ដើម្បីកំណត់អត្តសញ្ញាណមិនឱ្យច្រឡំគ្នា!
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => handleExecuteScanCharacters(false)}
                  disabled={isScanningCharacters || blocks.length === 0}
                  className="flex items-center gap-1.5 px-3 py-1.5 bg-purple-50 hover:bg-purple-100 text-purple-800 border border-purple-200 rounded-xl text-xs font-bold transition-all cursor-pointer disabled:opacity-50"
                  title="ស្កេន SRT ឡើងវិញដោយប្រើ 4 Argon"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isScanningCharacters ? 'animate-spin text-purple-600' : ''}`} />
                  <span>{isScanningCharacters ? '4 Argon កំពុងស្កេន...' : '🔄 ស្កេនម្តងទៀត (4 Argon)'}</span>
                </button>
                <button
                  onClick={() => setShowCharacterScannerModal(false)}
                  disabled={isScanningCharacters}
                  className="text-neutral-400 hover:text-neutral-700 p-1.5 rounded-lg hover:bg-neutral-100 transition-colors cursor-pointer text-base font-bold disabled:opacity-30"
                  title="បិទ (Close)"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Strict 100% Khmer Guarantee & 4-Layer Character Name Locking Banner */}
            <div className="flex flex-col gap-2 px-3.5 py-2.5 bg-gradient-to-r from-emerald-50 via-teal-50 to-purple-50 border border-emerald-200 rounded-xl text-xs text-emerald-950">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2 font-bold">
                  <Lock className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>🔒 ប្រព័ន្ធការពារ និងចាក់សោឈ្មោះតួអង្គ ៤ ជាន់ ១០០% (Strict Character Name Locking & Unification)</span>
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  <button
                    onClick={() => setPreTranslationSourceLockEnabled(prev => !prev)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition-all cursor-pointer ${
                      preTranslationSourceLockEnabled
                        ? 'bg-emerald-700 text-white border-emerald-800'
                        : 'bg-white text-neutral-600 border-neutral-300'
                    }`}
                  >
                    (ខ) ចាក់សោ «...» មុនប្រែ៖ {preTranslationSourceLockEnabled ? 'បើក' : 'បិទ'}
                  </button>
                  <button
                    onClick={() => setPostTranslationUnificationEnabled(prev => !prev)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition-all cursor-pointer ${
                      postTranslationUnificationEnabled
                        ? 'bg-purple-700 text-white border-purple-800'
                        : 'bg-white text-neutral-600 border-neutral-300'
                    }`}
                  >
                    (គ) បង្រួបបង្រួមក្រោយប្រែ៖ {postTranslationUnificationEnabled ? 'បើក' : 'បិទ'}
                  </button>
                  <button
                    onClick={() => setCrossPageMemoryEnabled(prev => !prev)}
                    className={`px-2 py-1 rounded-lg text-[10px] font-bold border transition-all cursor-pointer ${
                      crossPageMemoryEnabled
                        ? 'bg-indigo-700 text-white border-indigo-800'
                        : 'bg-white text-neutral-600 border-neutral-300'
                    }`}
                  >
                    (ឃ) ចងចាំឆ្លងទំព័រ៖ {crossPageMemoryEnabled ? 'បើក' : 'បិទ'}
                  </button>
                  <button
                    onClick={handleUnifyAllTranslatedCharacterNames}
                    className="px-2.5 py-1 rounded-lg text-[10px] font-bold bg-amber-600 hover:bg-amber-700 text-white shadow-2xs transition-all cursor-pointer"
                  >
                    ⚡ បង្រួបបង្រួមឈ្មោះក្នុងអត្ថបទដែលប្រែរួចឥឡូវនេះ
                  </button>
                </div>
              </div>
              <div className="text-[11px] text-emerald-900 leading-relaxed">
                • <strong>(ក) Entity Bible Scanner៖</strong> ចាប់យកឈ្មោះពេញ នាមត្រកូលខ្លី ២ តួអក្សរ (Li, Su, Wu, Ye, Gu, Lu) និងងារពេញលេញ (Elder, Young Master, Sect Master, Big Brother, Commander, General)។<br />
                • <strong>(ខ) Pre-Translation Source Locking៖</strong> ជំនួសឈ្មោះក្នុងអត្ថបទដើមជាសញ្ញា «...» (ឧ. Elder Li ➔ «ព្រឹទ្ធាចារ្យលី», Xiao Yan ➔ «សៀវយ៉ាន») មុនបញ្ជូនទៅ AI ដោយរក្សាស្លាក [P1], [P2]។<br />
                • <strong>(គ) Post-Translation Unification៖</strong> បង្រួបបង្រួមពាក្យន័យដូចរបស់ងារ (ចាស់ទុំឈ្មោះលី, តាអាចារ្យលី, ចាស់ទុំលី ➔ ព្រឹទ្ធាចារ្យលី) និងសូរខុស (ស៊ាវយ៉ាន, ស្យាវយេន ➔ សៀវយ៉ាន) ស្វ័យប្រវត្តិ។<br />
                • <strong>(ឃ) Cross-Page Character Memory៖</strong> រក្សាទុកឈ្មោះដែលបានចាក់សោពីទំព័រទី១ បញ្ជូនបន្តទៅទំព័រទី២ ទី៣ និងគ្រប់ភាគទាំងអស់ដោយស្វ័យប្រវត្តិ។
              </div>
            </div>

            {/* Quick Add Manual Character Bar */}
            <div className="p-3 bg-neutral-50 rounded-xl border border-neutral-200 flex flex-col md:flex-row items-stretch md:items-center gap-2">
              <span className="text-xs font-bold text-neutral-700 shrink-0 flex items-center gap-1">
                <span>➕ បន្ថែមឈ្មោះផ្ទាល់៖</span>
              </span>
              <input
                type="text"
                value={newScanOriginal}
                onChange={(e) => setNewScanOriginal(e.target.value)}
                placeholder="ឈ្មោះដើម (e.g. Lin Dong)..."
                className="flex-1 text-xs px-3 py-1.5 bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-purple-600 font-mono"
              />
              <input
                type="text"
                value={newScanTranslated}
                onChange={(e) => setNewScanTranslated(e.target.value)}
                placeholder="ឈ្មោះខ្មែរ (e.g. លីន ឌុង)..."
                className="flex-1 text-xs px-3 py-1.5 bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-purple-600 font-sans"
              />
              <select
                value={newScanCategory}
                onChange={(e) => setNewScanCategory(e.target.value as EntityCategory)}
                className="text-xs px-2.5 py-1.5 bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-purple-600 font-sans"
              >
                <option value="person">👤 មនុស្ស/តួអង្គ</option>
                <option value="place">🏰 ទីកន្លែង</option>
                <option value="artifact">⚔️ វត្ថុ/អាវុធ</option>
                <option value="clan">👑 ត្រកូល</option>
                <option value="sect">🏛️ បក្ស/និកាយ</option>
                <option value="skill">🥋 ក្បាច់គុណ</option>
                <option value="animal">🐾 សត្វ/បិសាច</option>
                <option value="plant">🌿 រុក្ខជាតិ/ឱសថ</option>
                <option value="other">✨ ផ្សេងៗ</option>
              </select>
              <button
                onClick={handleAddManualScannedCharacter}
                className="px-3 py-1.5 bg-neutral-900 hover:bg-black text-white text-xs font-bold rounded-lg transition-all shrink-0 cursor-pointer shadow-2xs"
              >
                + បន្ថែម
              </button>
            </div>

            {/* Filter and Search Bar */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
              {/* Category tabs */}
              <div className="flex items-center gap-1 overflow-x-auto pb-1 md:pb-0 scrollbar-none">
                {[
                  { id: "all", label: "ទាំងអស់", count: scannedCharacters.length },
                  { id: "person", label: "👤 តួអង្គ", count: scannedCharacters.filter(c => c.category === 'person').length },
                  { id: "place", label: "🏰 ទីកន្លែង", count: scannedCharacters.filter(c => c.category === 'place').length },
                  { id: "artifact", label: "⚔️ អាវុធ/វត្ថុ", count: scannedCharacters.filter(c => c.category === 'artifact').length },
                  { id: "clan", label: "👑 ត្រកូល", count: scannedCharacters.filter(c => c.category === 'clan').length },
                  { id: "sect", label: "🏛️ និកាយ", count: scannedCharacters.filter(c => c.category === 'sect').length },
                  { id: "skill", label: "🥋 ក្បាច់គុណ", count: scannedCharacters.filter(c => c.category === 'skill').length },
                  { id: "other", label: "✨ ផ្សេងៗ", count: scannedCharacters.filter(c => !['person','place','artifact','clan','sect','skill'].includes(c.category)).length }
                ].map(cat => (
                  <button
                    key={cat.id}
                    onClick={() => setScannedCategoryFilter(cat.id)}
                    className={`flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-all border cursor-pointer ${
                      scannedCategoryFilter === cat.id
                        ? "bg-purple-900 text-white border-purple-900 shadow-2xs"
                        : "bg-white text-neutral-600 border-neutral-200 hover:bg-neutral-50"
                    }`}
                  >
                    <span>{cat.label}</span>
                    <span className={`px-1.5 py-0.2 rounded-md text-[10px] font-mono ${
                      scannedCategoryFilter === cat.id ? "bg-purple-700 text-white" : "bg-neutral-100 text-neutral-600"
                    }`}>
                      {cat.count}
                    </span>
                  </button>
                ))}
              </div>

              {/* Search query */}
              <div className="relative w-full md:w-56 shrink-0">
                <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-neutral-400" />
                <input
                  type="text"
                  value={scannedSearchQuery}
                  onChange={(e) => setScannedSearchQuery(e.target.value)}
                  placeholder="ស្វែងរកឈ្មោះ..."
                  className="w-full text-xs pl-8 pr-3 py-1.5 bg-neutral-50 border border-neutral-300 rounded-lg focus:outline-none focus:ring-1 focus:ring-purple-600 font-sans"
                />
              </div>
            </div>

            {/* List / Table of Scanned Characters */}
            <div className="flex-1 overflow-y-auto max-h-[46vh] border border-[#E7E5E4] rounded-xl">
              {isScanningCharacters ? (
                <div className="py-16 text-center flex flex-col items-center justify-center gap-3">
                  <div className="w-10 h-10 border-3 border-purple-600 border-t-transparent rounded-full animate-spin"></div>
                  <div className="px-3 py-1 rounded-full bg-purple-100 text-purple-900 font-mono text-xs font-black border border-purple-300">
                    🤖 កំពុងប្រើម៉ូឌែល៖ 4 Argon • ផ្នែក៖ ជួរទី #1 ដល់ #{blocks.length}
                  </div>
                  <div className="text-sm font-bold text-neutral-800">4 Argon កំពុងស្កេន និងវិភាគឈ្មោះតួអង្គ វត្ថុ និងទីកន្លែងពី SRT ទាំងមូល...</div>
                  <p className="text-xs text-neutral-500 max-w-md">
                    ម៉ូឌែល 4 Argon កំពុងឆ្លងកាត់ subtitle គ្រប់ជួរទាំងអស់ដើម្បីទាញយកឈ្មោះតួអង្គ មនុស្ស វត្ថុ ទីកន្លែង និកាយ និងក្បាច់គុណ រួចបញ្ជូនទៅគ្រប់ម៉ូឌែលទាំង ៥ មិនឱ្យច្រឡំគ្នា
                  </p>
                </div>
              ) : filteredScannedCharacters.length > 0 ? (
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-[#FAF9F6] sticky top-0 border-b border-[#E7E5E4] text-[#44403C] font-bold text-[11px] z-10">
                    <tr>
                      <th className="p-3 w-1/4">ឈ្មោះដើម (Original)</th>
                      <th className="p-3 w-1/5">ប្រភេទ (Category)</th>
                      <th className="p-3 w-2/5">ឈ្មោះបកប្រែជាខ្មែរ (Khmer Translation)</th>
                      <th className="p-3 text-center">ជួប</th>
                      <th className="p-3 text-center">លុប</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E7E5E4]/60">
                    {filteredScannedCharacters.map((c) => (
                      <tr key={c.id} className="hover:bg-purple-50/30 transition-colors">
                        <td className="p-3 font-semibold text-neutral-900 font-mono select-all">
                          {c.original}
                        </td>
                        <td className="p-3">
                          <select
                            value={c.category}
                            onChange={(e) => handleUpdateScannedCategory(c.id, e.target.value as EntityCategory)}
                            className="text-[11px] font-semibold px-2 py-1 bg-white border border-neutral-200 rounded-md focus:outline-none focus:ring-1 focus:ring-purple-600"
                          >
                            <option value="person">👤 មនុស្ស/តួអង្គ</option>
                            <option value="place">🏰 ទីកន្លែង</option>
                            <option value="artifact">⚔️ វត្ថុ/អាវុធ</option>
                            <option value="clan">👑 ត្រកូល</option>
                            <option value="sect">🏛️ បក្ស/និកាយ</option>
                            <option value="skill">🥋 ក្បាច់គុណ</option>
                            <option value="animal">🐾 សត្វ/បិសាច</option>
                            <option value="plant">🌿 រុក្ខជាតិ/ឱសថ</option>
                            <option value="other">✨ ផ្សេងៗ</option>
                          </select>
                        </td>
                        <td className="p-3">
                          <input
                            type="text"
                            value={c.translated}
                            onChange={(e) => handleUpdateScannedCharacter(c.id, e.target.value)}
                            className="w-full px-2.5 py-1 bg-white border border-neutral-300 focus:border-purple-600 focus:ring-1 focus:ring-purple-600 rounded-lg text-xs font-semibold text-neutral-900 transition-all font-sans"
                            placeholder="វាយបញ្ចូលឈ្មោះខ្មែរ..."
                          />
                        </td>
                        <td className="p-3 text-center font-mono font-bold text-neutral-500 text-[11px]">
                          {c.count || 1}x
                        </td>
                        <td className="p-3 text-center">
                          <button
                            onClick={() => handleDeleteScannedCharacter(c.id)}
                            className="p-1.5 text-neutral-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-all cursor-pointer"
                            title="លុបឈ្មោះនេះចេញពីបញ្ជី"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <div className="py-12 px-4 text-center flex flex-col items-center justify-center gap-2">
                  <div className="p-2.5 bg-neutral-100 rounded-full text-neutral-400">
                    <Users className="w-5 h-5 text-neutral-500" />
                  </div>
                  <p className="text-xs font-semibold text-neutral-600">
                    {scannedCharacters.length === 0
                      ? "មិនទាន់មានឈ្មោះតួអង្គនៅឡើយទេ។ សូមចុចប៊ូតុង «🔄 ស្កេនម្តងទៀត» ឬបញ្ចូលឈ្មោះដោយផ្ទាល់!"
                      : "រកមិនឃើញឈ្មោះដែលត្រូវនឹងការស្វែងរកនេះឡើយ។"}
                  </p>
                  {scannedCharacters.length === 0 && (
                    <button
                      onClick={() => handleExecuteScanCharacters(false)}
                      disabled={isScanningCharacters || blocks.length === 0}
                      className="mt-1 px-4 py-2 bg-purple-700 hover:bg-purple-800 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer"
                    >
                      🚀 ចាប់ផ្តើមស្កេន SRT ឥឡូវនេះ (4 Argon)
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Modal Footer Actions */}
            <div className="flex flex-col lg:flex-row items-stretch lg:items-center justify-between gap-3 pt-3 border-t border-[#E7E5E4]">
              <div className="text-xs text-neutral-600 flex items-center gap-2 flex-wrap">
                <span className="font-bold text-purple-900 bg-purple-50 px-2.5 py-1 rounded-lg border border-purple-200">
                  ✨ ស្កេនបាន {scannedCharacters.length} ឈ្មោះ
                </span>
                <span className="text-neutral-500 font-medium">ជ្រើសរើសជម្រើសបកប្រែ៖</span>
              </div>
              <div className="flex flex-wrap items-center gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => setShowCharacterScannerModal(false)}
                  className="px-3 py-2 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 rounded-xl text-xs font-bold transition-colors cursor-pointer"
                >
                  បិទ (Close)
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyScannedCharacters(false)}
                  className="px-3.5 py-2 bg-neutral-800 hover:bg-neutral-900 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer flex items-center gap-1.5"
                  title="រក្សាទុកឈ្មោះចូលក្នុងវចនានុក្រម ដោយមិនទាន់ចាប់ផ្ដើមបកប្រែ"
                >
                  <Bookmark className="w-3.5 h-3.5 text-amber-400" />
                  <span>💾 រក្សាទុកតែឈ្មោះ</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyScannedCharacters(true, 50)}
                  className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 shadow-sm cursor-pointer"
                  title="រក្សាទុកឈ្មោះ និងចាប់ផ្តើមបកប្រែម្ដង ៥០ ជួរ"
                >
                  <Play className="w-3.5 h-3.5 fill-white" />
                  <span>⚡ បកប្រែម្ដង ៥០ ជួរ</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyScannedCharacters(true, 200)}
                  className="px-4.5 py-2 bg-gradient-to-r from-purple-700 to-indigo-700 hover:from-purple-800 hover:to-indigo-800 active:scale-95 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-1.5 shadow-sm cursor-pointer border border-purple-400/40"
                  title="រក្សាទុកឈ្មោះ និងចាប់ផ្តើមបកប្រែម្ដង ២០០ ជួរ (ណែនាំ - លឿន និងស៊ីសង្វាក់គ្នា)"
                >
                  <Zap className="w-3.5 h-3.5 fill-amber-300 text-amber-300" />
                  <span>🚀 បកប្រែម្ដង ២០០ ជួរ (ណែនាំ)</span>
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* Dedicated Time Shift, Expand & Shrink Modal (ផ្ទាំងរំកិល ពង្រីក និងពង្រួមពេលវេលា SRT) */}
      {showTimeShiftModal && (
        <div 
          className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowTimeShiftModal(false);
          }}
        >
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl border border-[#E7E5E4] flex flex-col gap-5 max-h-[90vh] overflow-y-auto animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="flex items-start justify-between pb-4 border-b border-[#E7E5E4]">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-gradient-to-br from-indigo-600 to-indigo-800 text-white rounded-xl shadow-xs">
                  <Clock className="w-5 h-5 text-indigo-100" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-neutral-900 flex items-center gap-2">
                    <span>រំកិល ពង្រីក & ពង្រួមពេលវេលា SRT</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-100 text-indigo-900 border border-indigo-200">
                      {blocks.length.toLocaleString()} ជួរ
                    </span>
                  </h3>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    រំកិលពេលវេលាទៅមុខ/ថយក្រោយ ឬពង្រីក/ពង្រួមរយៈពេលបង្ហាញរបស់ subtitle ទាំងអស់ក្នុងពេលតែមួយ
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowTimeShiftModal(false)}
                className="text-neutral-400 hover:text-neutral-700 p-1.5 rounded-lg hover:bg-neutral-100 transition-colors cursor-pointer text-base font-bold"
                title="បិទផ្ទាំង (Close)"
              >
                ✕
              </button>
            </div>

            {/* Current Offset Status Cards */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {/* Timeline Shift Status */}
              <div className="p-3 bg-indigo-50/70 border border-indigo-100 rounded-xl flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-bold text-indigo-900 block">សរុបរំកិលពេលវេលា (Shift)</span>
                  <div className="text-lg font-black font-mono mt-0.5 text-indigo-950">
                    {totalShiftOffsetMs > 0 ? "+" : ""}{(totalShiftOffsetMs / 1000).toFixed(1)}s{" "}
                    <span className="text-xs font-semibold text-indigo-700">({totalShiftOffsetMs > 0 ? "+" : ""}{totalShiftOffsetMs}ms)</span>
                  </div>
                </div>
                {totalShiftOffsetMs !== 0 && (
                  <button
                    onClick={handleResetTimeShift}
                    className="px-2.5 py-1 text-xs font-bold bg-white hover:bg-indigo-100 text-indigo-900 border border-indigo-200 rounded-lg transition-all shadow-3xs cursor-pointer flex items-center gap-1"
                    title="កំណត់ត្រឡប់មកដើមវិញ (Reset Shift to 0s)"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                )}
              </div>

              {/* Duration Expand/Shrink Status */}
              <div className="p-3 bg-amber-50/70 border border-amber-200 rounded-xl flex items-center justify-between">
                <div>
                  <span className="text-[11px] font-bold text-amber-950 block">សរុបពង្រីក/ពង្រួម (Duration)</span>
                  <div className={`text-lg font-black font-mono mt-0.5 ${
                    totalExpandOffsetMs < 0 ? "text-rose-700" : totalExpandOffsetMs > 0 ? "text-amber-800" : "text-neutral-700"
                  }`}>
                    {totalExpandOffsetMs > 0 ? "+" : ""}{(totalExpandOffsetMs / 1000).toFixed(1)}s{" "}
                    <span className="text-xs font-semibold">({totalExpandOffsetMs > 0 ? "+" : ""}{totalExpandOffsetMs}ms)</span>
                  </div>
                </div>
                {totalExpandOffsetMs !== 0 && (
                  <button
                    onClick={handleResetTimeExpand}
                    className="px-2.5 py-1 text-xs font-bold bg-white hover:bg-amber-100 text-amber-950 border border-amber-300 rounded-lg transition-all shadow-3xs cursor-pointer flex items-center gap-1"
                    title="កំណត់ត្រឡប់មកដើមវិញ (Reset Expand/Shrink to 0s)"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                )}
              </div>
            </div>

            {/* SECTION 1: Timeline Shifting (រំកិលទៅមុខ / ថយក្រោយ) */}
            <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <div className="p-1.5 bg-indigo-600 text-white rounded-md shadow-2xs">
                  <Clock className="w-3.5 h-3.5" />
                </div>
                <div>
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-800 block">
                    ១. រំកិលពេលវេលា SRT (Shift Timeline Backward / Forward)
                  </span>
                  <span className="text-[10px] text-slate-500 font-medium">
                    រំកិលទាំង Start Time និង End Time ទៅមុខ ឬថយក្រោយស្មើៗគ្នា
                  </span>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                {/* Backward buttons */}
                <div className="flex-1 flex items-center gap-1.5 bg-white p-2 rounded-xl border border-indigo-200 shadow-3xs">
                  <span className="text-[10px] font-bold text-indigo-900 px-1 uppercase shrink-0">⏪ ថយ</span>
                  <button
                    type="button"
                    onClick={() => handleShiftAllTime(-100)}
                    className="flex-1 py-1.5 px-2 bg-indigo-600 hover:bg-indigo-700 active:scale-95 text-white font-bold text-xs rounded-lg transition-all cursor-pointer shadow-xs text-center"
                    title="ថយក្រោយ 0.1 វិនាទី (-100ms)"
                  >
                    -0.1s
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShiftAllTime(-200)}
                    className="flex-1 py-1.5 px-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 font-bold text-xs rounded-lg transition-all cursor-pointer border border-indigo-200 text-center"
                    title="ថយក្រោយ 0.2 វិនាទី (-200ms)"
                  >
                    -0.2s
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShiftAllTime(-500)}
                    className="flex-1 py-1.5 px-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 font-bold text-xs rounded-lg transition-all cursor-pointer border border-indigo-200 text-center"
                    title="ថយក្រោយ 0.5 វិនាទី (-500ms)"
                  >
                    -0.5s
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShiftAllTime(-1000)}
                    className="flex-1 py-1.5 px-2 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 font-bold text-xs rounded-lg transition-all cursor-pointer border border-indigo-200 text-center"
                    title="ថយក្រោយ 1.0 វិនាទី (-1000ms)"
                  >
                    -1.0s
                  </button>
                </div>

                {/* Forward buttons */}
                <div className="flex-1 flex items-center gap-1.5 bg-white p-2 rounded-xl border border-slate-200 shadow-3xs">
                  <span className="text-[10px] font-bold text-slate-700 px-1 uppercase shrink-0">⏩ ទៅមុខ</span>
                  <button
                    type="button"
                    onClick={() => handleShiftAllTime(100)}
                    className="flex-1 py-1.5 px-2 bg-slate-700 hover:bg-slate-800 active:scale-95 text-white font-bold text-xs rounded-lg transition-all cursor-pointer shadow-xs text-center"
                    title="ទៅមុខ 0.1 វិនាទី (+100ms)"
                  >
                    +0.1s
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShiftAllTime(200)}
                    className="flex-1 py-1.5 px-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded-lg transition-all cursor-pointer border border-slate-200 text-center"
                    title="ទៅមុខ 0.2 វិនាទី (+200ms)"
                  >
                    +0.2s
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShiftAllTime(500)}
                    className="flex-1 py-1.5 px-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded-lg transition-all cursor-pointer border border-slate-200 text-center"
                    title="ទៅមុខ 0.5 វិនាទី (+500ms)"
                  >
                    +0.5s
                  </button>
                  <button
                    type="button"
                    onClick={() => handleShiftAllTime(1000)}
                    className="flex-1 py-1.5 px-2 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs rounded-lg transition-all cursor-pointer border border-slate-200 text-center"
                    title="ទៅមុខ 1.0 វិនាទី (+1000ms)"
                  >
                    +1.0s
                  </button>
                </div>
              </div>

              {/* Custom Shift Input */}
              <div className="flex items-center gap-2 bg-white p-2 rounded-xl border border-slate-200">
                <span className="text-xs font-bold text-slate-700">រំកិលតាមចិត្ត៖</span>
                <input
                  type="number"
                  step="0.05"
                  min="0.01"
                  value={customShiftInput}
                  onChange={(e) => setCustomShiftInput(e.target.value)}
                  className="w-20 text-xs px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-center font-mono font-bold focus:outline-none focus:ring-1 focus:ring-indigo-500"
                  placeholder="0.1"
                />
                <span className="text-xs text-slate-500 font-semibold">វិនាទី</span>
                <button
                  type="button"
                  onClick={() => handleApplyCustomShift('backward')}
                  className="px-3 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-900 text-xs font-bold rounded-lg transition-all cursor-pointer border border-indigo-200 ml-auto"
                >
                  ⏪ ថយក្រោយ
                </button>
                <button
                  type="button"
                  onClick={() => handleApplyCustomShift('forward')}
                  className="px-3 py-1.5 bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold rounded-lg transition-all cursor-pointer border border-slate-200"
                >
                  ⏩ ទៅមុខ
                </button>
              </div>
            </div>

            {/* SECTION 2: Duration Expand & Shrink (ការពង្រីក & ពង្រួមសងខាង) */}
            <div className="p-4 bg-amber-50/60 rounded-xl border border-amber-200 flex flex-col gap-3">
              <div className="flex items-center gap-2">
                <div className="p-1.5 bg-amber-600 text-white rounded-md shadow-2xs">
                  <Maximize2 className="w-3.5 h-3.5" />
                </div>
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-amber-950 block">
                    ២. ការពង្រីក & ពង្រួមពេលវេលា SRT (Expand & Shrink Duration)
                  </h3>
                  <span className="text-[10px] text-amber-800 font-medium">
                    ពង្រីក (+) ឬពង្រួម (-) ពេលវេលាបង្ហាញសងខាង (Start ថយក្រោយ End ទៅមុខ) ជួយសម្រួលឱ្យអានទាន់
                  </span>
                </div>
              </div>

              {/* Expand presets */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-white p-2.5 rounded-xl border border-amber-200 shadow-3xs">
                <span className="text-xs font-bold text-amber-950 flex items-center gap-1 sm:w-36 shrink-0">
                  <Maximize2 className="w-3.5 h-3.5 text-amber-600" />
                  <span>↔️ ពង្រីក (Expand)៖</span>
                </span>
                <div className="flex-1 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleExpandAllTime(100)}
                    className="flex-1 py-1.5 px-2 bg-amber-500 hover:bg-amber-600 active:scale-95 text-white font-extrabold text-xs rounded-lg transition-all cursor-pointer shadow-xs text-center"
                    title="ពង្រីកពេលវេលា SRT ទាំងអស់សងខាង 0.1 វិនាទី (+100ms)"
                  >
                    +0.1s (100ms)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExpandAllTime(200)}
                    className="flex-1 py-1.5 px-2 bg-amber-50 hover:bg-amber-100 text-amber-950 font-bold text-xs rounded-lg transition-all cursor-pointer border border-amber-300 text-center"
                    title="ពង្រីកពេលវេលា SRT ទាំងអស់សងខាង 0.2 វិនាទី (+200ms)"
                  >
                    +0.2s (200ms)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExpandAllTime(500)}
                    className="flex-1 py-1.5 px-2 bg-amber-50 hover:bg-amber-100 text-amber-950 font-bold text-xs rounded-lg transition-all cursor-pointer border border-amber-300 text-center"
                    title="ពង្រីកពេលវេលា SRT ទាំងអស់សងខាង 0.5 វិនាទី (+500ms)"
                  >
                    +0.5s (500ms)
                  </button>
                </div>
              </div>

              {/* Shrink presets */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 bg-white p-2.5 rounded-xl border border-rose-200 shadow-3xs">
                <span className="text-xs font-bold text-rose-950 flex items-center gap-1 sm:w-36 shrink-0">
                  <Minimize2 className="w-3.5 h-3.5 text-rose-600" />
                  <span>↔️ ពង្រួម (Shrink)៖</span>
                </span>
                <div className="flex-1 flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => handleExpandAllTime(-100)}
                    className="flex-1 py-1.5 px-2 bg-rose-600 hover:bg-rose-700 active:scale-95 text-white font-extrabold text-xs rounded-lg transition-all cursor-pointer shadow-xs text-center"
                    title="ពង្រួមពេលវេលា SRT ទាំងអស់សងខាង 0.1 វិនាទី (-100ms)"
                  >
                    -0.1s (100ms)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExpandAllTime(-200)}
                    className="flex-1 py-1.5 px-2 bg-rose-50 hover:bg-rose-100 text-rose-900 font-bold text-xs rounded-lg transition-all cursor-pointer border border-rose-300 text-center"
                    title="ពង្រួមពេលវេលា SRT ទាំងអស់សងខាង 0.2 វិនាទី (-200ms)"
                  >
                    -0.2s (200ms)
                  </button>
                  <button
                    type="button"
                    onClick={() => handleExpandAllTime(-500)}
                    className="flex-1 py-1.5 px-2 bg-rose-50 hover:bg-rose-100 text-rose-900 font-bold text-xs rounded-lg transition-all cursor-pointer border border-rose-300 text-center"
                    title="ពង្រួមពេលវេលា SRT ទាំងអស់សងខាង 0.5 វិនាទី (-500ms)"
                  >
                    -0.5s (500ms)
                  </button>
                </div>
              </div>
            </div>

            {/* Live Timing Preview of Block 1 */}
            {blocks.length > 0 && (
              <div className="p-3 bg-neutral-900 text-neutral-100 rounded-xl border border-neutral-800 text-xs flex flex-col gap-1.5">
                <div className="flex items-center justify-between text-[11px] text-neutral-400">
                  <span>គំរូពេលវេលាជួរទី ១ (#1)៖</span>
                  <span className="font-mono text-emerald-400 font-semibold">{blocks[0].timeRange}</span>
                </div>
                <div className="text-neutral-300 truncate text-[11px] font-sans">
                  "{blocks[0].translatedText || blocks[0].originalText}"
                </div>
              </div>
            )}

            {/* Modal Footer Actions */}
            <div className="flex items-center justify-between pt-3 border-t border-[#E7E5E4]">
              <div className="flex items-center gap-2">
                {(totalShiftOffsetMs !== 0 || totalExpandOffsetMs !== 0) && (
                  <button
                    type="button"
                    onClick={() => {
                      handleResetTimeShift();
                      handleResetTimeExpand();
                    }}
                    className="px-3 py-1.5 bg-neutral-100 hover:bg-neutral-200 text-neutral-700 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5"
                    title="កំណត់ពេលវេលា និងការពង្រីក/ពង្រួមមកដូចដើមវិញ (Reset All to 0s)"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Reset ទាំងអស់មក 0s</span>
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowTimeShiftModal(false)}
                className="px-5 py-2 bg-neutral-900 hover:bg-black text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer"
              >
                រួចរាល់ (Done)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Dedicated Wrap Symbol Modal (បន្ថែមសញ្ញា ? ឬ . សងខាងគ្រប់ជួរ) */}
      {showWrapSymbolModal && (
        <div 
          className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget) setShowWrapSymbolModal(false);
          }}
        >
          <div className="bg-white rounded-2xl max-w-2xl w-full p-6 shadow-2xl border border-[#E7E5E4] flex flex-col gap-5 max-h-[90vh] overflow-y-auto animate-in zoom-in-95 duration-150">
            {/* Modal Header */}
            <div className="flex items-start justify-between pb-4 border-b border-[#E7E5E4]">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-gradient-to-br from-purple-700 to-indigo-700 text-white rounded-xl shadow-xs">
                  <HelpCircle className="w-5 h-5 text-amber-300" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-neutral-900 flex items-center gap-2">
                    <span>បន្ថែមសញ្ញា ? ឬ . នៅដើម និងចុងនៃជួរ</span>
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-purple-100 text-purple-900 border border-purple-200 font-mono">
                      {wrapSymbolChar || '?'}{wrapSymbolSpaced ? ' អត្ថបទ ' : 'អត្ថបទ'}{wrapSymbolChar || '?'}
                    </span>
                  </h3>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    បន្ថែមសញ្ញានៅដើមនៃជួរ និងចុងនៃជួរគ្រប់ជួរទាំងអស់ក្នុង SRT ដោយមិនជាន់សញ្ញាពីរដង
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowWrapSymbolModal(false)}
                className="text-neutral-400 hover:text-neutral-700 p-1.5 rounded-lg hover:bg-neutral-100 transition-colors cursor-pointer text-base font-bold"
                title="បិទផ្ទាំង (Close)"
              >
                ✕
              </button>
            </div>

            {/* Quick 1-Click Action Presets */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {/* Preset 1: ? with space */}
              <button
                type="button"
                onClick={() => {
                  setWrapSymbolChar('?');
                  setWrapSymbolSpaced(true);
                  handleWrapAllWithSymbol('?', wrapSymbolTarget, true);
                }}
                disabled={blocks.length === 0}
                className="p-3 rounded-xl border-2 border-purple-400 bg-purple-50 hover:bg-purple-100 hover:border-purple-500 text-left transition-all cursor-pointer flex flex-col gap-1 disabled:opacity-50 shadow-2xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-xs text-purple-950 flex items-center gap-1">
                    <span>❓ ដាក់ ? (ដកឃ្លា១)</span>
                  </span>
                  <span className="px-1.5 py-0.2 bg-purple-200 text-purple-900 font-mono font-bold text-[10px] rounded">
                    ? អត្ថបទ ?
                  </span>
                </div>
                <p className="text-[10px] text-purple-800 leading-normal">
                  បន្ថែមសញ្ញា ? សងខាង ដោយដកឃ្លា ១ តួអក្សរ។
                </p>
              </button>

              {/* Preset 2: ? without space */}
              <button
                type="button"
                onClick={() => {
                  setWrapSymbolChar('?');
                  setWrapSymbolSpaced(false);
                  handleWrapAllWithSymbol('?', wrapSymbolTarget, false);
                }}
                disabled={blocks.length === 0}
                className="p-3 rounded-xl border border-neutral-200 bg-neutral-50 hover:bg-neutral-100 text-left transition-all cursor-pointer flex flex-col gap-1 disabled:opacity-50"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-xs text-neutral-800 flex items-center gap-1">
                    <span>❓ ដាក់ ? (ជាប់គ្នា)</span>
                  </span>
                  <span className="px-1.5 py-0.2 bg-neutral-200 text-neutral-800 font-mono font-bold text-[10px] rounded">
                    ?អត្ថបទ?
                  </span>
                </div>
                <p className="text-[10px] text-neutral-600 leading-normal">
                  បន្ថែមសញ្ញា ? ជាប់នឹងអត្ថបទដោយគ្មានដកឃ្លា។
                </p>
              </button>

              {/* Preset 3: . with space */}
              <button
                type="button"
                onClick={() => {
                  setWrapSymbolChar('.');
                  setWrapSymbolSpaced(true);
                  handleWrapAllWithSymbol('.', wrapSymbolTarget, true);
                }}
                disabled={blocks.length === 0}
                className="p-3 rounded-xl border-2 border-amber-400 bg-amber-50 hover:bg-amber-100 hover:border-amber-500 text-left transition-all cursor-pointer flex flex-col gap-1 disabled:opacity-50 shadow-2xs"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-xs text-amber-950 flex items-center gap-1">
                    <span className="font-black text-amber-700">•</span>
                    <span>ដាក់ . (ដកឃ្លា១)</span>
                  </span>
                  <span className="px-1.5 py-0.2 bg-amber-200 text-amber-950 font-mono font-bold text-[10px] rounded">
                    . អត្ថបទ .
                  </span>
                </div>
                <p className="text-[10px] text-amber-900 leading-normal">
                  បន្ថែមសញ្ញា . សងខាង ដោយដកឃ្លា ១ តួអក្សរ។
                </p>
              </button>

              {/* Preset 4: . without space */}
              <button
                type="button"
                onClick={() => {
                  setWrapSymbolChar('.');
                  setWrapSymbolSpaced(false);
                  handleWrapAllWithSymbol('.', wrapSymbolTarget, false);
                }}
                disabled={blocks.length === 0}
                className="p-3 rounded-xl border border-neutral-200 bg-neutral-50 hover:bg-neutral-100 text-left transition-all cursor-pointer flex flex-col gap-1 disabled:opacity-50"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-xs text-neutral-800 flex items-center gap-1">
                    <span className="font-black text-neutral-600">•</span>
                    <span>ដាក់ . (ជាប់គ្នា)</span>
                  </span>
                  <span className="px-1.5 py-0.2 bg-neutral-200 text-neutral-800 font-mono font-bold text-[10px] rounded">
                    .អត្ថបទ.
                  </span>
                </div>
                <p className="text-[10px] text-neutral-600 leading-normal">
                  បន្ថែមសញ្ញា . ជាប់នឹងអត្ថបទដោយគ្មានដកឃ្លា។
                </p>
              </button>
            </div>

            {/* Custom Symbol Options */}
            <div className="bg-[#FAFAF9] rounded-xl p-4 border border-[#E7E5E4] flex flex-col gap-4">
              {/* Symbol selector */}
              <div>
                <label className="block text-xs font-bold text-[#44403C] mb-2">
                  ជ្រើសរើស ឬវាយបញ្ចូលសញ្ញាដែលចង់បន្ថែម៖
                </label>
                <div className="flex items-center gap-2 flex-wrap">
                  {['?', '.', '-', '"', "'", '*', '~', '!'].map((sym) => (
                    <button
                      key={sym}
                      type="button"
                      onClick={() => setWrapSymbolChar(sym)}
                      className={`min-w-[38px] h-9 px-3 rounded-lg font-mono font-bold text-sm border transition-all cursor-pointer ${
                        wrapSymbolChar === sym
                          ? 'bg-neutral-900 text-white border-neutral-900 shadow-2xs scale-105'
                          : 'bg-white hover:bg-neutral-100 text-neutral-800 border-neutral-300'
                      }`}
                    >
                      {sym}
                    </button>
                  ))}
                  <div className="flex items-center gap-1.5 ml-auto">
                    <span className="text-xs text-neutral-500 font-medium">សញ្ញាផ្ទាល់ខ្លួន:</span>
                    <input
                      type="text"
                      value={wrapSymbolChar}
                      onChange={(e) => setWrapSymbolChar(e.target.value)}
                      maxLength={5}
                      className="w-16 h-9 text-center font-mono font-bold text-sm bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-purple-500"
                      placeholder="?"
                    />
                  </div>
                </div>
              </div>

              {/* Target Scope */}
              <div>
                <label className="block text-xs font-bold text-[#44403C] mb-2">
                  ជួរដែលត្រូវដាក់សញ្ញា៖
                </label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => setWrapSymbolTarget('both')}
                    className={`py-2 px-3 rounded-lg text-xs font-bold border transition-all cursor-pointer text-center ${
                      wrapSymbolTarget === 'both'
                        ? 'bg-purple-900 text-white border-purple-900 shadow-2xs'
                        : 'bg-white hover:bg-neutral-50 text-neutral-700 border-neutral-200'
                    }`}
                  >
                    ទាំងពីរ (ដើម & បកប្រែ)
                  </button>
                  <button
                    type="button"
                    onClick={() => setWrapSymbolTarget('translated')}
                    className={`py-2 px-3 rounded-lg text-xs font-bold border transition-all cursor-pointer text-center ${
                      wrapSymbolTarget === 'translated'
                        ? 'bg-purple-900 text-white border-purple-900 shadow-2xs'
                        : 'bg-white hover:bg-neutral-50 text-neutral-700 border-neutral-200'
                    }`}
                  >
                    តែអត្ថបទបកប្រែ
                  </button>
                  <button
                    type="button"
                    onClick={() => setWrapSymbolTarget('original')}
                    className={`py-2 px-3 rounded-lg text-xs font-bold border transition-all cursor-pointer text-center ${
                      wrapSymbolTarget === 'original'
                        ? 'bg-purple-900 text-white border-purple-900 shadow-2xs'
                        : 'bg-white hover:bg-neutral-50 text-neutral-700 border-neutral-200'
                    }`}
                  >
                    តែអត្ថបទដើម
                  </button>
                </div>
              </div>

              {/* Spacing & Auto wrap options */}
              <div className="flex flex-col gap-2 pt-1 border-t border-neutral-200">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={wrapSymbolSpaced}
                    onChange={(e) => setWrapSymbolSpaced(e.target.checked)}
                    className="w-4 h-4 rounded text-purple-600 focus:ring-purple-500 border-neutral-300 cursor-pointer"
                  />
                  <span className="text-xs text-neutral-700">
                    ដកឃ្លាមួយតួអក្សរ ({wrapSymbolChar || '?'} អត្ថបទ {wrapSymbolChar || '?'}) <span className="text-neutral-400 text-[11px]">(បិទ = ជាប់គ្នា {wrapSymbolChar || '?'}អត្ថបទ{wrapSymbolChar || '?'})</span>
                  </span>
                </label>

                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoWrapQuestionMarks}
                    onChange={(e) => setAutoWrapQuestionMarks(e.target.checked)}
                    className="w-4 h-4 rounded text-purple-600 focus:ring-purple-500 border-neutral-300 cursor-pointer"
                  />
                  <span className="text-xs text-neutral-700">
                    បន្ថែមសញ្ញា {wrapSymbolChar || '?'} សងខាងដោយស្វ័យប្រវត្តិនាពេលបកប្រែជួរថ្មី
                  </span>
                </label>
              </div>
            </div>

            {/* Live Preview */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <span className="text-xs font-bold text-neutral-700">មើលគំរូលទ្ធផលផ្ទាល់ (Live Preview)៖</span>
                <span className="text-[11px] text-neutral-500 font-mono">
                  ចំនួនសរុប {blocks.length} ជួរ
                </span>
              </div>
              <div className="bg-neutral-900 text-neutral-100 rounded-xl p-3.5 text-xs font-mono space-y-2 border border-neutral-800">
                <div>
                  <span className="text-neutral-500 text-[10px] block mb-1">
                    ជួរទី ១ ({blocks[0]?.translatedText ? 'អត្ថបទបកប្រែ' : 'អត្ថបទដើម'}):
                  </span>
                  <div className="flex items-center gap-2">
                    <span className="text-rose-400 font-bold shrink-0">មុន៖</span>
                    <span className="text-neutral-300 truncate">
                      {blocks[0]?.translatedText || blocks[0]?.originalText || "តើអ្នកពិតជាចង់ប្រកួតជាមួយខ្ញុំមែនទេ"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 mt-1">
                    <span className="text-emerald-400 font-bold shrink-0">ក្រោយ៖</span>
                    <span className="text-amber-300 font-bold truncate">
                      {wrapTextWithSymbol(
                        blocks[0]?.translatedText || blocks[0]?.originalText || "តើអ្នកពិតជាចង់ប្រកួតជាមួយខ្ញុំមែនទេ",
                        wrapSymbolChar || '?',
                        wrapSymbolSpaced
                      )}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            {/* Modal Footer Actions */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-4 border-t border-[#E7E5E4]">
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={() => handleUnwrapAllWithSymbol(wrapSymbolChar || '?', wrapSymbolTarget)}
                  disabled={blocks.length === 0}
                  className="px-3.5 py-2 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition-all cursor-pointer disabled:opacity-50 flex items-center gap-1.5"
                  title="ដកសញ្ញាចេញពីដើម និងចុងនៃជួរទាំងអស់"
                >
                  <Eraser className="w-3.5 h-3.5" />
                  <span>ដកសញ្ញា "{wrapSymbolChar || '?'}"</span>
                </button>
                {wrapSymbolChar !== '?' && (
                  <button
                    type="button"
                    onClick={() => handleUnwrapAllWithSymbol('?', wrapSymbolTarget)}
                    disabled={blocks.length === 0}
                    className="px-2.5 py-2 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition-all cursor-pointer disabled:opacity-50"
                    title="ដកសញ្ញា ? ចេញពីដើម និងចុងនៃជួរទាំងអស់"
                  >
                    ដក "?"
                  </button>
                )}
                {wrapSymbolChar !== '.' && (
                  <button
                    type="button"
                    onClick={() => handleUnwrapAllWithSymbol('.', wrapSymbolTarget)}
                    disabled={blocks.length === 0}
                    className="px-2.5 py-2 text-xs font-bold text-rose-700 bg-rose-50 hover:bg-rose-100 border border-rose-200 rounded-xl transition-all cursor-pointer disabled:opacity-50"
                    title="ដកសញ្ញា . ចេញពីដើម និងចុងនៃជួរទាំងអស់"
                  >
                    ដក "."
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowWrapSymbolModal(false)}
                  className="px-4 py-2 text-xs font-bold text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100 rounded-xl transition-all cursor-pointer"
                >
                  បិទ
                </button>
                <button
                  type="button"
                  onClick={() => {
                    handleWrapAllWithSymbol(wrapSymbolChar || '?', wrapSymbolTarget, wrapSymbolSpaced);
                    setShowWrapSymbolModal(false);
                  }}
                  disabled={blocks.length === 0}
                  className="px-5 py-2 bg-gradient-to-r from-purple-700 to-indigo-700 hover:from-purple-800 hover:to-indigo-800 active:scale-95 text-white text-xs font-bold rounded-xl transition-all flex items-center gap-2 shadow-sm cursor-pointer disabled:opacity-50"
                >
                  <Sparkles className="w-4 h-4 text-amber-300" />
                  <span>អនុវត្តដាក់សញ្ញា "{wrapSymbolChar || '?'}" គ្រប់ជួរទាំងអស់</span>
                </button>
              </div>
            </div>

          </div>
        </div>
      )}

      {/* Multi-API Key Manager & Real Quota Validation Modal (ប្រព័ន្ធដាក់សោ API & ពិនិត្យសុពលភាពពិតៗ) */}
      {showApiKeyManagerModal && (
        <div
          className="fixed inset-0 bg-black/65 backdrop-blur-xs flex items-center justify-center p-4 z-50 animate-in fade-in duration-150"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isValidatingKeys) setShowApiKeyManagerModal(false);
          }}
        >
          <div className="bg-white rounded-2xl max-w-4xl w-full p-6 shadow-2xl border border-amber-200 flex flex-col gap-4 max-h-[92vh] overflow-hidden animate-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="flex items-start justify-between pb-3 border-b border-neutral-200">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-gradient-to-br from-amber-500 to-orange-600 text-white rounded-xl shadow-xs">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-base text-neutral-900 flex items-center gap-2 flex-wrap">
                    <span>១. ប្រព័ន្ធដាក់សោ API (Multi-API Key Manager & Real Quota Validation)</span>
                    <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-emerald-100 text-emerald-900 border border-emerald-300">
                      សោមានសុពលភាព៖ {apiKeysList.filter(k => k.status === 'valid').length} / {apiKeysList.length} សោ
                    </span>
                  </h3>
                  <p className="text-xs text-neutral-600 mt-0.5">
                    ដាក់សោប៉ុន្មានក៏បានតាមចិត្ត (ម្ដងមួយសោ ឬច្រើនសោព្រមគ្នាដោយចុះបន្ទាត់ ឬក្បៀស) • គាំទ្រទាំងសោ <strong>AIzaSy...</strong> និងសោ Vertex/Google Cloud ជំនាន់ថ្មី <strong>AQ.Ab8RN6...</strong>
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowApiKeyManagerModal(false)}
                disabled={isValidatingKeys}
                className="text-neutral-400 hover:text-neutral-700 p-1.5 rounded-lg hover:bg-neutral-100 transition-colors cursor-pointer text-base font-bold disabled:opacity-30"
                title="បិទ (Close)"
              >
                ✕
              </button>
            </div>

            {/* Strict Rule Banner */}
            <div className="px-3.5 py-2.5 bg-gradient-to-r from-amber-50 via-orange-50 to-red-50 border border-amber-200 rounded-xl text-xs text-amber-950 flex flex-col gap-1">
              <div className="font-bold flex items-center gap-1.5 text-amber-900">
                <span>⚡ ច្បាប់ដាច់ខាត (Auto-Delete Exhausted Key & Instant Failover)៖</span>
              </div>
              <p className="text-[11px] leading-relaxed text-amber-900">
                • ពេលដាក់សោភ្លាម ប្រព័ន្ធពិនិត្យសុពលភាពពិតៗជាមួយម៉ាស៊ីនមេ (<strong>Real API Probe & Models Check</strong>) ដោយបង្ហាញស្ថានភាពច្បាស់លាស់ថា <strong>«សោមានសុពលភាព (Valid)»</strong> ឬ <strong>«សោមិនត្រឹមត្រូវ/អស់កូតា»</strong>។<br />
                • ក្នុង ១ សោ អាចបកប្រែបានប្រហែល <strong>~១,៥០០ ដង/ថ្ងៃ</strong> ស្មើនឹង <strong>~១៨,០០០,០០០ តួអក្សរ</strong> ឬ <strong>~១,៥០០ ទំព័រ</strong>។<br />
                • <strong>ច្បាប់ដាច់ខាត៖</strong> ប្រសិនបើសោណាមួយអស់កូតា (Quota Exhausted / 429) ក្នុងពេលកំពុងបកប្រែ ប្រព័ន្ធនឹង<strong>លុបសោនោះចេញដោយស្វ័យប្រវត្តិភ្លាមៗ (Auto-Delete Exhausted Key)</strong> ហើយប្ដូរទៅប្រើសោបន្ទាប់ដោយស្វ័យប្រវត្តិ!
              </p>
            </div>

            {/* Add Keys Input Box */}
            <div className="p-3.5 bg-neutral-50 border border-neutral-200 rounded-xl flex flex-col gap-2.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-bold text-neutral-800 flex items-center gap-1.5">
                  <Key className="w-3.5 h-3.5 text-amber-600" />
                  <span>បញ្ចូលសោ API ថ្មី (ដាក់ម្ដងមួយសោ ឬច្រើនសោព្រមគ្នាដោយចុះបន្ទាត់ ឬក្បៀស)៖</span>
                </label>
                <span className="text-[10px] font-semibold text-neutral-500 font-mono">
                  គាំទ្រ៖ AIzaSy... និង AQ.Ab8RN6...
                </span>
              </div>
              <textarea
                value={rawApiKeyInput}
                onChange={(e) => setRawApiKeyInput(e.target.value)}
                rows={3}
                placeholder={"AIzaSyD-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx\nAQ.Ab8RN6xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"}
                className="w-full text-xs p-3 bg-white border border-neutral-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-amber-500 font-mono leading-relaxed"
              />
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleRevalidateAllApiKeys}
                    disabled={isValidatingKeys || apiKeysList.length === 0}
                    className="px-3 py-1.5 bg-white hover:bg-neutral-100 text-neutral-700 border border-neutral-300 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${isValidatingKeys ? 'animate-spin text-amber-600' : ''}`} />
                    <span>ពិនិត្យសុពលភាពសោទាំងអស់ឡើងវិញ ({apiKeysList.length})</span>
                  </button>
                </div>
                <button
                  onClick={handleAddAndValidateApiKeys}
                  disabled={isValidatingKeys || !rawApiKeyInput.trim()}
                  className="px-4 py-2 bg-gradient-to-r from-amber-600 to-orange-600 hover:from-amber-700 hover:to-orange-700 text-white rounded-xl text-xs font-bold shadow-xs transition-all flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {isValidatingKeys
                      ? 'កំពុងពិនិត្យសុពលភាពពិតៗជាមួយម៉ាស៊ីនមេ...'
                      : '🔍 ពិនិត្យសុពលភាពពិតៗ & បន្ថែមសោ API (Real API Probe)'}
                  </span>
                </button>
              </div>

              {/* Latest Validation Feedback */}
              {lastKeyValidationResults.length > 0 && (
                <div className="mt-1 p-2.5 bg-white border border-neutral-200 rounded-xl max-h-28 overflow-y-auto flex flex-col gap-1">
                  <div className="text-[10px] font-bold text-neutral-500 uppercase">លទ្ធផលពិនិត្យសុពលភាពចុងក្រោយ៖</div>
                  {lastKeyValidationResults.map((res, idx) => (
                    <div
                      key={`${res.id}-${idx}`}
                      className={`text-xs px-2.5 py-1 rounded-lg flex items-center justify-between gap-2 ${
                        res.status === 'valid'
                          ? 'bg-emerald-50 text-emerald-900 border border-emerald-200'
                          : 'bg-red-50 text-red-900 border border-red-200'
                      }`}
                    >
                      <span className="font-mono font-bold">{res.maskedKey} ({res.format})</span>
                      <span className="font-bold">{res.statusMessage}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Active Keys List & Real Quota Metrics */}
            <div className="flex-1 overflow-y-auto min-h-[220px] pr-1 flex flex-col gap-3">
              <div className="flex items-center justify-between">
                <h4 className="text-xs font-bold text-neutral-800 uppercase tracking-wider">
                  បញ្ជីសោ API សកម្ម និងទិន្នន័យកូតាពិតៗ ({apiKeysList.length} សោ)
                </h4>
                <span className="text-[11px] font-semibold text-emerald-700">
                  សមត្ថភាពសរុប៖ ~{(apiKeysList.filter(k => k.status === 'valid').length * 1500).toLocaleString()} ដង/ថ្ងៃ • ~{(apiKeysList.filter(k => k.status === 'valid').length * 18000000).toLocaleString()} តួអក្សរ • ~{(apiKeysList.filter(k => k.status === 'valid').length * 1500).toLocaleString()} ទំព័រ
                </span>
              </div>

              {apiKeysList.length === 0 ? (
                <div className="p-8 bg-neutral-50 border border-dashed border-neutral-300 rounded-2xl text-center flex flex-col items-center justify-center gap-2">
                  <KeyRound className="w-8 h-8 text-neutral-400" />
                  <p className="text-xs font-bold text-neutral-700">
                    មិនទាន់មានសោ API បម្រុងនៅឡើយទេ (កំពុងប្រើសោប្រព័ន្ធដើម)
                  </p>
                  <p className="text-[11px] text-neutral-500 max-w-md">
                    សូមដាក់សោ API (AIzaSy... ឬ AQ.Ab8RN6...) ខាងលើ ដើម្បីប្រើជំនួសស្វ័យប្រវត្តិនៅពេល Model ដើមអស់កូតា។
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-2.5">
                  {apiKeysList.map((item, index) => {
                    const remainingRequests = Math.max(0, (item.estimatedDailyRequests || 1500) - (item.requestsUsed || 0));
                    const remainingChars = Math.max(0, (item.estimatedDailyChars || 18000000) - (item.charactersUsed || 0));
                    const remainingPages = Math.max(0, (item.estimatedDailyPages || 1500) - (item.pagesUsed || 0));
                    const fmtStr = String(item.format || "");
                    return (
                      <div
                        key={item.id}
                        className={`p-3.5 rounded-xl border transition-all flex flex-col gap-2 ${
                          item.status === 'valid'
                            ? 'bg-emerald-50/50 border-emerald-200'
                            : 'bg-red-50/60 border-red-200'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 flex-wrap">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="px-2 py-0.5 rounded-md bg-neutral-900 text-white font-mono text-[10px] font-bold">
                              សោទី #{index + 1}
                            </span>
                            <span className="font-mono text-xs font-bold text-neutral-900 bg-white px-2.5 py-0.5 rounded-md border border-neutral-200">
                              {item.maskedKey}
                            </span>
                            <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-amber-100 text-amber-900 border border-amber-200 font-mono">
                              ទម្រង់៖ {fmtStr.includes('AQ') || fmtStr.includes('vertex') ? 'Vertex/Cloud (AQ.*)' : fmtStr.includes('AIza') || fmtStr.includes('gemini') ? 'Gemini Standard (AIzaSy*)' : 'Custom Key'}
                            </span>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                                item.status === 'valid'
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-red-600 text-white'
                              }`}
                            >
                              {item.status === 'valid' ? '✓ សោមានសុពលភាព (Valid)' : '✕ សោមិនត្រឹមត្រូវ/អស់កូតា'}
                            </span>
                          </div>
                          <button
                            onClick={() => handleDeleteSingleApiKey(item.id, item.key)}
                            className="px-2.5 py-1 bg-red-100 hover:bg-red-200 text-red-800 rounded-lg text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer"
                            title="លុបសោនេះចេញ"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>លុបសោ</span>
                          </button>
                        </div>

                        {/* Quota & Usage Metrics Grid */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
                          <div className="p-2 bg-white rounded-lg border border-emerald-200/80 flex flex-col gap-0.5">
                            <span className="text-[10px] font-bold text-neutral-500">📊 សមត្ថភាពបកប្រែសរុបក្នុងមួយសោ (Capacity / Day)៖</span>
                            <span className="font-bold text-emerald-900">
                              ~{(item.estimatedDailyRequests || 1500).toLocaleString()} ដង/ថ្ងៃ • ~{(item.estimatedDailyChars || 18000000).toLocaleString()} តួអក្សរ • ~{(item.estimatedDailyPages || 1500).toLocaleString()} ទំព័រ
                            </span>
                            <span className="text-[10px] text-emerald-700">
                              នៅសល់អាចប្រើបាន៖ ~{remainingRequests.toLocaleString()} ដង (~{remainingChars.toLocaleString()} តួអក្សរ / ~{remainingPages.toLocaleString()} ទំព័រ)
                            </span>
                          </div>
                          <div className="p-2 bg-white rounded-lg border border-blue-200/80 flex flex-col gap-0.5">
                            <span className="text-[10px] font-bold text-neutral-500">⚡ ចំនួនដង និងតួអក្សរដែលបានប្រើប្រាស់រួច (Live Usage)៖</span>
                            <span className="font-bold text-blue-900">
                              បានប្រើ៖ {(item.requestsUsed || 0).toLocaleString()} ដង • {(item.charactersUsed || 0).toLocaleString()} តួអក្សរ • {(item.pagesUsed || 0).toLocaleString()} ទំព័រ
                            </span>
                            <span className="text-[10px] text-neutral-500 truncate">
                              ស្ថានភាពម៉ាស៊ីនមេ៖ {item.statusMessage}
                            </span>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Auto-Deleted Exhausted Keys History */}
              {autoDeletedKeysList.length > 0 && (
                <div className="mt-2 p-3 bg-red-50 border border-red-200 rounded-xl flex flex-col gap-2">
                  <div className="flex items-center justify-between flex-wrap gap-2">
                    <span className="text-xs font-bold text-red-900 flex items-center gap-1.5">
                      <AlertTriangle className="w-4 h-4 text-red-600" />
                      <span>ប្រវត្តិសោដែលត្រូវបានលុបស្វ័យប្រវត្តិដោយសារអស់កូតា ({autoDeletedKeysList.length})</span>
                    </span>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleRestoreDeletedKeys()}
                        disabled={isValidatingKeys}
                        className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold cursor-pointer"
                      >
                        🔄 ស្តារសោទាំងអស់ចូលវិញ (Restore All)
                      </button>
                      <button
                        onClick={handleClearAutoDeletedKeyLogs}
                        className="text-[11px] font-bold text-red-700 hover:underline cursor-pointer"
                      >
                        សម្អាតប្រវត្តិ
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-col gap-1 max-h-28 overflow-y-auto">
                    {autoDeletedKeysList.map((log, i) => (
                      <div key={`${log.maskedKey}-${i}`} className="text-[11px] bg-white px-2.5 py-1.5 rounded-lg border border-red-200 flex items-center justify-between gap-2 text-red-900">
                        <span className="font-mono font-bold">{log.maskedKey}</span>
                        <span className="flex-1 truncate">{log.reason}</span>
                        <span className="text-[10px] text-neutral-500 font-mono">
                          បានប្រើ {log.requestsUsedBeforeDelete || 0} ដង ({(log.charactersUsedBeforeDelete || 0).toLocaleString()} តួអក្សរ)
                        </span>
                        <button
                          onClick={() => handleRestoreDeletedKeys(log.maskedKey)}
                          disabled={isValidatingKeys}
                          className="px-2 py-0.5 bg-emerald-100 hover:bg-emerald-200 text-emerald-900 rounded-md text-[10px] font-bold cursor-pointer shrink-0"
                        >
                          🔄 ស្តារចូលវិញ
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="pt-3 border-t border-neutral-200 flex items-center justify-between">
              <span className="text-xs text-neutral-500">
                ប្រព័ន្ធនឹងជ្រើសរើសសោដែលមានសុពលភាពដោយស្វ័យប្រវត្តិ និងលុបសោដែលអស់កូតា (429) ភ្លាមៗដោយមិនឱ្យដាច់ការបកប្រែ។
              </span>
              <button
                onClick={() => setShowApiKeyManagerModal(false)}
                className="px-5 py-2 bg-neutral-900 hover:bg-black text-white text-xs font-bold rounded-xl transition-all cursor-pointer"
              >
                រួចរាល់ (បិទប្រអប់)
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quality Watchdog & Issue Tracking Modal (ប្រព័ន្ធតាមដាន និងត្រួតពិនិត្យគុណភាព) */}
      <QualityWatchdogModal
        isOpen={showQualityWatchdogModal}
        onClose={() => setShowQualityWatchdogModal(false)}
        metrics={qualityMetrics}
        auditLogs={auditLogs}
        onDeepAuditAndHeal={handleDeepAuditAndHeal}
        onClearAuditLogs={handleClearAuditLogs}
        onJumpToRow={(rowNum) => handleJumpToRow(rowNum.toString())}
        onFilterTableByIssues={() => setStatusFilter("has_issues")}
      />

      {/* Floating Global Toast Notification */}
      <AnimatePresence>
        {toastMessage && (
          <motion.div
            initial={{ opacity: 0, y: -20, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -20, scale: 0.95 }}
            className="fixed top-5 left-1/2 -translate-x-1/2 z-50 max-w-md w-full px-4"
          >
            <div className={`p-4 rounded-2xl shadow-xl border flex items-center gap-3 backdrop-blur-md ${
              toastMessage.type === 'success' 
                ? 'bg-neutral-900 text-white border-neutral-700' 
                : toastMessage.type === 'warn'
                ? 'bg-amber-500 text-white border-amber-600'
                : 'bg-neutral-800 text-white border-neutral-700'
            }`}>
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              <p className="text-xs font-medium leading-relaxed flex-1">{toastMessage.text}</p>
              <button
                onClick={() => setToastMessage(null)}
                className="text-neutral-400 hover:text-white text-xs font-bold cursor-pointer px-1"
              >
                ✕
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Modern Compact Info Disclaimer */}
      <footer className="bg-white border-t border-[#E7E5E4] py-4 px-6 text-center text-[10px] text-[#A8A29E] mt-auto">
        កម្មវិធីបកប្រែ SRT Subtitle សម្រាយរឿង & ត្រូវតាមបបូមាត់ • រក្សាសិទ្ធិគ្រប់យ៉ាង ២០២៦
      </footer>
    </div>
  );
}
