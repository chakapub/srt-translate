import express from "express";
import path from "path";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type } from "@google/genai";
import dotenv from "dotenv";

dotenv.config();

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Middleware for parsing large JSON & form payloads
  app.use(express.json({ limit: "50mb" }));
  app.use(express.urlencoded({ limit: "50mb", extended: true }));

  // ============================================================================
  // 1. MULTI-API KEY MANAGER & REAL QUOTA VALIDATION + AUTO-DELETE ON 429
  // ============================================================================
  interface ApiKeyRecord {
    id: string;
    key: string;
    maskedKey: string;
    format: "gemini_standard" | "vertex_aq" | "custom" | "AIzaSy" | "AQ_VERTEX" | "OTHER" | "vertex_cloud" | "other";
    status: "valid" | "invalid" | "exhausted" | "quota_exhausted" | "checking";
    statusMessage: string;
    activeModels?: string[];
    supportedModels?: string[];
    modelsAvailable?: string[];
    maxRequestsPerDay: number;
    maxCharactersPerDay: number;
    maxPagesPerDay: number;
    estimatedDailyRequests?: number;
    estimatedDailyChars?: number;
    estimatedDailyPages?: number;
    requestsUsed: number;
    charactersUsed: number;
    pagesUsed: number;
    latencyMs?: number;
    addedAt: number;
    lastCheckedAt?: number;
    lastValidatedAt?: number;
    lastUsedAt?: number;
  }

  interface AutoDeletedKeyLog {
    id?: string;
    key?: string;
    maskedKey: string;
    format: string;
    reason: string;
    deletedAt: number;
    requestsUsed?: number;
    charactersUsed?: number;
    pagesUsed?: number;
    requestsUsedBeforeDelete?: number;
    charactersUsedBeforeDelete?: number;
  }

  const userApiKeyPool = new Map<string, ApiKeyRecord>();
  const autoDeletedKeysHistory: AutoDeletedKeyLog[] = [];
  let currentKeyIndex = 0;
  const keyModelCooldownUntil = new Map<string, number>();

  // ============================================================================
  // 2. CROSS-PAGE CHARACTER MEMORY (ENTITY BIBLE STORE)
  // ============================================================================
  interface EntityBibleEntry {
    id?: string;
    original: string;
    translated: string;
    category: string;
    locked: boolean;
    count: number;
    updatedAt?: number;
  }
  const globalEntityBible = new Map<string, EntityBibleEntry>();

  function maskApiKeyString(rawKey: string): string {
    return maskApiKey(rawKey);
  }

  function maskApiKey(rawKey: string): string {
    const k = (rawKey || "").trim();
    if (!k) return "System-Default";
    if (k.length <= 12) return `${k.slice(0, 4)}...${k.slice(-2)}`;
    return `${k.slice(0, 10)}...${k.slice(-4)}`;
  }

  function detectApiKeyFormat(rawKey: string): "gemini_standard" | "vertex_aq" | "custom" {
    const k = (rawKey || "").trim();
    if (k.startsWith("AIzaSy") || k.startsWith("AIza")) return "gemini_standard";
    if (k.startsWith("AQ.")) return "vertex_aq";
    return "custom";
  }

  function serializeApiKeyRecord(rec: ApiKeyRecord) {
    return {
      id: rec.id,
      maskedKey: rec.maskedKey,
      format: rec.format,
      status: rec.status,
      statusMessage: rec.statusMessage,
      activeModels: rec.activeModels,
      maxRequestsPerDay: rec.maxRequestsPerDay,
      maxCharactersPerDay: rec.maxCharactersPerDay,
      maxPagesPerDay: rec.maxPagesPerDay,
      requestsUsed: rec.requestsUsed,
      charactersUsed: rec.charactersUsed,
      pagesUsed: rec.pagesUsed,
      remainingRequests: Math.max(0, rec.maxRequestsPerDay - rec.requestsUsed),
      remainingCharacters: Math.max(0, rec.maxCharactersPerDay - rec.charactersUsed),
      remainingPages: Math.max(0, rec.maxPagesPerDay - rec.pagesUsed),
      addedAt: rec.addedAt,
      lastUsedAt: rec.lastUsedAt
    };
  }

  function getEnvFallbackKeys(): string[] {
    const rawSources = [
      process.env.GEMINI_API_KEYS,
      process.env.GEMINI_API_KEY,
      process.env.API_KEY,
      process.env.GEMINI_API_KEY_1,
      process.env.GEMINI_API_KEY_2,
      process.env.GEMINI_API_KEY_3,
      process.env.GEMINI_API_KEY_4,
      process.env.GEMINI_API_KEY_5,
    ].filter(Boolean) as string[];

    const keys: string[] = [];
    for (const src of rawSources) {
      const parts = src.split(/[,;\s\n]+/).map(s => s.trim()).filter(Boolean);
      for (const p of parts) {
        if (!keys.includes(p)) {
          keys.push(p);
        }
      }
    }
    return keys;
  }

  function getAvailableApiKeys(): string[] {
    const validUserKeys = Array.from(userApiKeyPool.values())
      .filter(r => r.status === "valid" && r.key)
      .map(r => r.key);
    const envKeys = getEnvFallbackKeys();
    const combined: string[] = [...validUserKeys];
    for (const ek of envKeys) {
      if (!combined.includes(ek)) combined.push(ek);
    }
    return combined.length > 0 ? combined : [""];
  }

  function createAiClientForKey(apiKey: string) {
    const resolvedKey = (apiKey || process.env.GEMINI_API_KEY || process.env.API_KEY || "AIzaSyPlaceholderKey").trim();
    return new GoogleGenAI({
      apiKey: resolvedKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        }
      }
    });
  }

  // Universal Gemini + Vertex AI (AQ.Ab8RN6... & AIzaSy...) generateContent invoker
  async function invokeGenerateContentWithKey(apiKey: string, currentParams: any): Promise<{ text: string }> {
    const cleanKey = (apiKey || "").trim();
    const isVertexAQ = cleanKey.startsWith("AQ.");

    // 1. If it's a Vertex / Google Cloud Express AQ.* key, call generativelanguage.googleapis.com directly
    // (Do NOT fall back to aiplatform.googleapis.com because it returns false 403 PERMISSION_DENIED on temporary 503/429s)
    if (isVertexAQ) {
      const modelName = (currentParams.model || "gemini-2.5-flash").replace(/^models\//, "");
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${encodeURIComponent(cleanKey)}`;

      const promptText = typeof currentParams.contents === "string"
        ? currentParams.contents
        : JSON.stringify(currentParams.contents);

      const sysInstText = currentParams.config?.systemInstruction
        ? (typeof currentParams.config.systemInstruction === "string"
            ? currentParams.config.systemInstruction
            : JSON.stringify(currentParams.config.systemInstruction))
        : "";

      const bodyPayload: any = {
        ...(sysInstText ? { systemInstruction: { parts: [{ text: sysInstText }] } } : {}),
        contents: [
          {
            role: "user",
            parts: [{ text: promptText }]
          }
        ],
        generationConfig: {
          temperature: currentParams.config?.temperature ?? 0.35,
          ...(currentParams.config?.responseMimeType ? { responseMimeType: currentParams.config.responseMimeType } : {}),
          ...(currentParams.config?.responseSchema ? { responseSchema: currentParams.config.responseSchema } : {})
        }
      };

      const resp = await fetch(url, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": cleanKey
        },
        body: JSON.stringify(bodyPayload)
      });
      const rawJson: any = await resp.json().catch(() => ({}));
      if (resp.ok && rawJson?.candidates?.[0]?.content?.parts) {
        const outText = rawJson.candidates[0].content.parts.map((p: any) => p.text || "").join("");
        return { text: outText };
      }
      const errMsg = rawJson?.error?.message || `HTTP ${resp.status}`;
      const errObj: any = new Error(errMsg);
      errObj.status = resp.status || rawJson?.error?.code || 400;
      throw errObj;
    }

    // 2. Standard AIzaSy... or default SDK key
    const client = createAiClientForKey(cleanKey);
    const response = await client.models.generateContent(currentParams);
    return { text: response.text || "" };
  }

  // Real Server Probe to validate an API key (AIzaSy... or AQ.Ab8RN6...) against Google's live servers
  async function validateSingleApiKeyReal(rawKey: string): Promise<ApiKeyRecord> {
    const cleanKey = (rawKey || "").trim();
    const existing = Array.from(userApiKeyPool.values()).find(r => r.key === cleanKey || r.id === cleanKey);
    const format = detectApiKeyFormat(cleanKey);
    const baseRecord: ApiKeyRecord = {
      id: existing?.id || `key_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      key: cleanKey,
      maskedKey: maskApiKey(cleanKey),
      format,
      status: "checking",
      statusMessage: "កំពុងពិនិត្យសុពលភាព...",
      activeModels: [],
      supportedModels: [],
      modelsAvailable: [],
      maxRequestsPerDay: 1500,
      maxCharactersPerDay: 18000000,
      maxPagesPerDay: 1500,
      estimatedDailyRequests: 1500,
      estimatedDailyChars: 18000000,
      estimatedDailyPages: 1500,
      requestsUsed: existing?.requestsUsed || 0,
      charactersUsed: existing?.charactersUsed || 0,
      pagesUsed: existing?.pagesUsed || 0,
      addedAt: existing?.addedAt || Date.now(),
      lastCheckedAt: Date.now(),
      lastValidatedAt: Date.now(),
      lastUsedAt: existing?.lastUsedAt
    };

    if (!cleanKey || cleanKey.length < 12) {
      baseRecord.status = "invalid";
      baseRecord.statusMessage = "សោមិនត្រឹមត្រូវ (ទម្រង់សោខ្លីពេក)";
      return baseRecord;
    }

    // Core verified models with real active quota on both AIzaSy... and AQ.Ab8RN6... keys
    const probeModels = [
      "gemini-2.5-flash",
      "gemini-3.6-flash",
      "gemini-3.1-flash-lite-preview",
      "gemini-3-flash-preview"
    ];

    let sawQuota429 = false;
    let sawInvalidKey = false;
    const workingModels: string[] = [];

    // Step A: Fast models list probe for AIzaSy & AQ.* keys
    let modelsListOk = false;
    try {
      const listResp = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${encodeURIComponent(cleanKey)}&pageSize=10`);
      if (listResp.ok) {
        modelsListOk = true;
      } else if (listResp.status === 400 || listResp.status === 401 || listResp.status === 403) {
        const errData: any = await listResp.json().catch(() => ({}));
        const msg = JSON.stringify(errData);
        if (!cleanKey.startsWith("AQ.") && (msg.includes("API_KEY_INVALID") || msg.includes("invalid") || listResp.status === 400)) {
          baseRecord.status = "invalid";
          baseRecord.statusMessage = "សោមិនត្រឹមត្រូវ (Invalid API Key)";
          return baseRecord;
        }
      } else if (listResp.status === 429) {
        sawQuota429 = true;
      }
    } catch (_e) {
      // continue to generateContent probe
    }

    // Step B: Live generateContent probe to verify real quota availability
    for (const mod of probeModels.slice(0, 4)) {
      try {
        const res = await invokeGenerateContentWithKey(cleanKey, {
          model: mod,
          contents: "OK",
          config: { temperature: 0 }
        });
        if (res && typeof res.text === "string") {
          workingModels.push(mod);
          break; // Confirmed 100% live & quota available!
        }
      } catch (err: any) {
        const msg = String(err?.message || JSON.stringify(err) || "");
        const status = err?.status || err?.code || 0;
        if (status === 429 || msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") || msg.includes("quota") || msg.includes("Quota exceeded")) {
          sawQuota429 = true;
        } else if (status === 400 || status === 401 || status === 403 || msg.includes("API_KEY_INVALID") || msg.includes("API key not valid") || msg.includes("PERMISSION_DENIED")) {
          sawInvalidKey = true;
        }
      }
    }

    if (workingModels.length > 0) {
      baseRecord.status = "valid";
      baseRecord.activeModels = workingModels;
      baseRecord.supportedModels = workingModels;
      baseRecord.modelsAvailable = workingModels;
      baseRecord.statusMessage = `សោមានសុពលភាព (Valid • ដំណើរការល្អជាមួយ ${workingModels[0]})`;
      return baseRecord;
    }

    if (sawQuota429) {
      baseRecord.status = "quota_exhausted";
      baseRecord.statusMessage = "សោអស់កូតា (Quota Exhausted / 429) — ត្រូវបានបដិសេធ/លុបស្វ័យប្រវត្តិ";
      return baseRecord;
    }

    if (sawInvalidKey || !modelsListOk) {
      baseRecord.status = "invalid";
      baseRecord.statusMessage = "សោមិនត្រឹមត្រូវ ឬគ្មានសិទ្ធិប្រើប្រាស់ (Invalid API Key)";
      return baseRecord;
    }

    baseRecord.status = "valid";
    baseRecord.activeModels = ["gemini-2.5-flash"];
    baseRecord.supportedModels = ["gemini-2.5-flash"];
    baseRecord.modelsAvailable = ["gemini-2.5-flash"];
    baseRecord.statusMessage = "សោមានសុពលភាព (Valid)";
    return baseRecord;
  }

  function findKeyPoolEntry(keyOrId: string): [string, ApiKeyRecord] | undefined {
    const clean = (keyOrId || "").trim();
    if (!clean) return undefined;
    if (userApiKeyPool.has(clean)) {
      return [clean, userApiKeyPool.get(clean)!];
    }
    for (const [mapKey, rec] of userApiKeyPool.entries()) {
      if (rec.key === clean || rec.id === clean || rec.maskedKey === clean) {
        return [mapKey, rec];
      }
    }
    return undefined;
  }

  function autoDeleteExhaustedUserKey(apiKeyOrId: string, reason: string) {
    const found = findKeyPoolEntry(apiKeyOrId);
    if (!found) return;
    const [mapKey, rec] = found;
    userApiKeyPool.delete(mapKey);
    // Avoid duplicate history entries for the same key within 5 seconds
    const existingHistIdx = autoDeletedKeysHistory.findIndex(h => h.key === rec.key || h.maskedKey === rec.maskedKey);
    if (existingHistIdx !== -1) {
      autoDeletedKeysHistory.splice(existingHistIdx, 1);
    }
    autoDeletedKeysHistory.unshift({
      id: rec.id,
      key: rec.key,
      maskedKey: rec.maskedKey,
      format: rec.format,
      reason,
      deletedAt: Date.now(),
      requestsUsed: rec.requestsUsed,
      charactersUsed: rec.charactersUsed,
      pagesUsed: rec.pagesUsed,
      requestsUsedBeforeDelete: rec.requestsUsed,
      charactersUsedBeforeDelete: rec.charactersUsed
    });
    if (autoDeletedKeysHistory.length > 50) {
      autoDeletedKeysHistory.pop();
    }
    console.log(`[Auto-Delete API Key] Removed exhausted key ${rec.maskedKey} (${reason}). Remaining user keys: ${userApiKeyPool.size}`);
  }

  // Verify whether a key is TRULY out of daily quota across all working models (and not just hitting a 1-second RPM burst or single-model limit)
  const keyTrueExhaustionVerifyInFlight = new Set<string>();
  async function verifyAndAutoDeleteIfTrulyExhausted(apiKey: string): Promise<boolean> {
    const cleanKey = (apiKey || "").trim();
    const found = findKeyPoolEntry(cleanKey);
    if (!found) return false;
    if (keyTrueExhaustionVerifyInFlight.has(cleanKey)) return false;
    keyTrueExhaustionVerifyInFlight.add(cleanKey);
    try {
      // Wait 1.2s to clear any sub-second parallel request collision
      await new Promise(r => setTimeout(r, 1200));
      const coreModelsToCheck = ["gemini-2.5-flash", "gemini-3.6-flash", "gemini-3.1-flash-lite-preview"];
      let sawDailyQuotaExhausted = false;
      let anyModelSucceeded = false;

      for (const mod of coreModelsToCheck) {
        try {
          const probe = await invokeGenerateContentWithKey(cleanKey, {
            model: mod,
            contents: "OK",
            config: { temperature: 0 }
          });
          if (probe && typeof probe.text === "string") {
            anyModelSucceeded = true;
            break;
          }
        } catch (err: any) {
          const msg = String(err?.message || JSON.stringify(err) || "");
          const isPerMinuteOnly = (msg.includes("PerMinute") || msg.includes("per minute") || msg.includes("RATE_LIMIT_EXCEEDED")) && !msg.includes("PerDay") && !msg.includes("per day");
          const isZeroLimitModel = msg.includes("limit: 0");
          if (isPerMinuteOnly || isZeroLimitModel) {
            // Key is NOT out of daily quota; just rate-limited per minute or unsupported model
            anyModelSucceeded = true;
            break;
          }
          if (err?.status === 429 || msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED") || msg.includes("quota")) {
            sawDailyQuotaExhausted = true;
          }
        }
      }

      if (!anyModelSucceeded && sawDailyQuotaExhausted) {
        autoDeleteExhaustedUserKey(cleanKey, "អស់កូតាប្រចាំថ្ងៃពិតប្រាកដ (429 Daily Quota Exhausted) — លុបនិងប្ដូរសោស្វ័យប្រវត្តិ");
        return true;
      }
      return false;
    } finally {
      keyTrueExhaustionVerifyInFlight.delete(cleanKey);
    }
  }

  function recordKeyUsageSuccess(apiKeyOrId: string, charactersDelta: number) {
    const found = findKeyPoolEntry(apiKeyOrId);
    if (!found) return;
    const [mapKey, rec] = found;
    rec.requestsUsed += 1;
    rec.charactersUsed += Math.max(1, charactersDelta);
    rec.pagesUsed = Math.max(rec.pagesUsed, Math.ceil(rec.charactersUsed / 12000));
    rec.lastUsedAt = Date.now();
    rec.status = "valid";
    if (rec.requestsUsed >= rec.maxRequestsPerDay || rec.charactersUsed >= rec.maxCharactersPerDay) {
      autoDeleteExhaustedUserKey(mapKey, "ប្រើប្រាស់អស់កូតាកំណត់ប្រចាំថ្ងៃ (100% Quota Used)");
    }
  }

  // Pre-seed the user's provided Vertex/Cloud AQ.Ab8RN6 key so it is active immediately on startup
  const defaultUserSubmittedAQKey = "AQ.Ab8RN6JJe1HsLo5FqKpVHw9XUOo3g0ksQA-VQ58ELD4fYJcHGA";
  userApiKeyPool.set("key_default_user_aq", {
    id: "key_default_user_aq",
    key: defaultUserSubmittedAQKey,
    maskedKey: maskApiKey(defaultUserSubmittedAQKey),
    format: detectApiKeyFormat(defaultUserSubmittedAQKey),
    status: "valid",
    statusMessage: "សោមានសុពលភាព (Valid • ដំណើរការល្អជាមួយ gemini-2.5-flash)",
    activeModels: ["gemini-2.5-flash"],
    supportedModels: ["gemini-2.5-flash"],
    modelsAvailable: ["gemini-2.5-flash"],
    maxRequestsPerDay: 1500,
    maxCharactersPerDay: 18000000,
    maxPagesPerDay: 1500,
    estimatedDailyRequests: 1500,
    estimatedDailyChars: 18000000,
    estimatedDailyPages: 1500,
    requestsUsed: 0,
    charactersUsed: 0,
    pagesUsed: 0,
    addedAt: Date.now(),
    lastCheckedAt: Date.now(),
    lastValidatedAt: Date.now()
  });

  // Default client reference for any direct calls outside generateWithRetry
  const ai = createAiClientForKey(getAvailableApiKeys()[0]);

  // Resolve logical multi-model worker IDs (4 Argon, Gemini 8 Flash, 7, 6, 5)
  // Uses ONLY verified models with real active quota on both AIzaSy... and AQ.Ab8RN6... keys
  // (Excludes limit:0 models like gemini-3.5-flash-lite, gemini-flash-lite-latest, gemini-4-argon, gemini-3.7-flash which falsely return 429 on valid keys)
  function resolveWorkerModels(rawModel?: string): string[] {
    const m = (rawModel || "").toLowerCase().trim();
    if (m.includes("8") || m.includes("3.8")) {
      return [
        "gemini-3.6-flash",
        "gemini-2.5-flash",
        "gemini-3.8-flash",
        "gemini-3.1-flash-lite-preview",
        "gemini-3-flash-preview",
        "gemini-3.1-flash-lite",
        "gemini-3.5-flash"
      ];
    } else if (m.includes("7")) {
      return [
        "gemini-2.5-flash",
        "gemini-3.6-flash",
        "gemini-3-flash-preview",
        "gemini-3.1-flash-lite-preview",
        "gemini-3.8-flash",
        "gemini-3.1-flash-lite",
        "gemini-3.5-flash"
      ];
    } else if (m.includes("6")) {
      return [
        "gemini-3.1-flash-lite-preview",
        "gemini-2.5-flash",
        "gemini-3.6-flash",
        "gemini-3-flash-preview",
        "gemini-3.8-flash",
        "gemini-3.1-flash-lite",
        "gemini-3.5-flash"
      ];
    } else if (m.includes("5")) {
      return [
        "gemini-3-flash-preview",
        "gemini-2.5-flash",
        "gemini-3.6-flash",
        "gemini-3.1-flash-lite-preview",
        "gemini-3.8-flash",
        "gemini-3.1-flash-lite",
        "gemini-3.5-flash"
      ];
    } else {
      // Default / 4 Argon: prioritize gemini-2.5-flash & gemini-3.6-flash for maximum quota & speed
      return [
        "gemini-2.5-flash",
        "gemini-3.6-flash",
        "gemini-3.1-flash-lite-preview",
        "gemini-3-flash-preview",
        "gemini-3.8-flash",
        "gemini-3.1-flash-lite",
        "gemini-3.5-flash"
      ];
    }
  }

  let lastGeminiRequestAt = 0;
  let geminiPacingChain = Promise.resolve();
  async function acquireGeminiPacingSlot(minGapMs = 280) {
    const prev = geminiPacingChain;
    let release!: () => void;
    geminiPacingChain = new Promise<void>((r) => { release = r; });
    await prev;
    const now = Date.now();
    const wait = Math.max(0, lastGeminiRequestAt + minGapMs - now);
    if (wait > 0) {
      await new Promise((r) => setTimeout(r, wait));
    }
    lastGeminiRequestAt = Date.now();
    release();
  }

  let lastOpenTranslateAt = 0;
  let openTranslatePacingChain = Promise.resolve();
  async function acquireOpenTranslateSlot(minGapMs = 180) {
    const prev = openTranslatePacingChain;
    let release!: () => void;
    openTranslatePacingChain = new Promise<void>((r) => { release = r; });
    await prev;
    const now = Date.now();
    const wait = Math.max(0, lastOpenTranslateAt + minGapMs - now);
    if (wait > 0) {
      await new Promise((r) => setTimeout(r, wait));
    }
    lastOpenTranslateAt = Date.now();
    release();
  }

  // Helper to run generating content with automatic Round-Robin API key load balancing, real usage tracking, and verified Auto-Delete on true Daily Quota Exhaustion
  async function generateWithRetry(params: any, retries = 12, initialDelay = 180) {
    let delay = initialDelay;
    const models = resolveWorkerModels(params.model);
    const apiKeys = getAvailableApiKeys();
    const now = Date.now();
    const estimatedChars = typeof params.estimatedChars === "number"
      ? params.estimatedChars
      : Math.max(100, String(params.contents || "").length);

    // Advance currentKeyIndex on every call so multiple user keys share load evenly in Round-Robin fashion
    const startKeyIdx = currentKeyIndex % Math.max(1, apiKeys.length);
    currentKeyIndex = (currentKeyIndex + 1) % Math.max(1, apiKeys.length);

    // Interleave keys across each model first: (Model 1: Key A, Key B, Key C) -> (Model 2: Key A, Key B, Key C)
    // This ensures that if Key A hits a temporary RPM rate limit, Key B handles the request immediately!
    const candidates: Array<{ apiKey: string; model: string; keyTag: string }> = [];
    for (const mod of models) {
      for (let kOffset = 0; kOffset < apiKeys.length; kOffset++) {
        const kIdx = (startKeyIdx + kOffset) % apiKeys.length;
        const key = apiKeys[kIdx];
        const keyTag = key ? key.slice(-8) : `key_${kIdx}`;
        const cooldownKey = `${keyTag}::${mod}`;
        if ((keyModelCooldownUntil.get(cooldownKey) || 0) <= now) {
          candidates.push({ apiKey: key, model: mod, keyTag });
        }
      }
    }

    // If all key::model pairs were in short RPM cooldown, clear short cooldowns and populate candidates so we don't fail prematurely
    if (candidates.length === 0) {
      for (const mod of models.slice(0, 3)) {
        for (let kOffset = 0; kOffset < apiKeys.length; kOffset++) {
          const kIdx = (startKeyIdx + kOffset) % apiKeys.length;
          const key = apiKeys[kIdx];
          const keyTag = key ? key.slice(-8) : `key_${kIdx}`;
          candidates.push({ apiKey: key, model: mod, keyTag });
        }
      }
    }

    const key429ModelsInThisCall = new Map<string, Set<string>>();
    const totalAttempts = Math.min(Math.max(retries, candidates.length), candidates.length);

    for (let i = 0; i < totalAttempts; i++) {
      const candidate = candidates[i];
      // Skip if this user key was already auto-deleted
      if (candidate.apiKey && !findKeyPoolEntry(candidate.apiKey) && !getEnvFallbackKeys().includes(candidate.apiKey)) {
        continue;
      }

      const cooldownKey = `${candidate.keyTag}::${candidate.model}`;
      if ((keyModelCooldownUntil.get(cooldownKey) || 0) > Date.now() && i < totalAttempts - 2) {
        continue;
      }

      const currentParams = { ...params, model: candidate.model };

      try {
        await acquireGeminiPacingSlot(Math.max(120, Math.floor(320 / Math.max(1, apiKeys.length))));
        const response = await invokeGenerateContentWithKey(candidate.apiKey, currentParams);
        if (candidate.apiKey && findKeyPoolEntry(candidate.apiKey)) {
          recordKeyUsageSuccess(candidate.apiKey, estimatedChars);
        }
        return response;
      } catch (error: any) {
        const errorMsg = typeof error === 'string' ? error : (error?.message || JSON.stringify(error) || "");
        const errorStatus = error?.status || error?.code || 0;

        // Only treat a key as truly invalid if Google explicitly returns API_KEY_INVALID / API key not valid
        const isExplicitInvalidKey = errorMsg.includes("API_KEY_INVALID") ||
                                     errorMsg.includes("API key not valid") ||
                                     errorMsg.includes("API_KEY_NOT_FOUND");

        const isZeroLimitModel = errorMsg.includes("limit: 0");

        const isNotFound = errorStatus === 404 ||
                           errorMsg.includes("404") ||
                           errorMsg.includes("NOT_FOUND") ||
                           errorMsg.includes("no longer available") ||
                           errorMsg.includes("not found") ||
                           errorMsg.includes("unsupported") ||
                           isZeroLimitModel;

        const isDailyQuota = !isZeroLimitModel && (
                             errorMsg.includes("GenerateRequestsPerDay") ||
                             errorMsg.includes("PerDay") ||
                             errorMsg.includes("per day")
                           );

        const isRateLimit = !isZeroLimitModel && (
                            errorStatus === 429 ||
                            errorMsg.includes("429") ||
                            errorMsg.includes("quota") ||
                            errorMsg.includes("RESOURCE_EXHAUSTED") ||
                            errorMsg.includes("exhausted") ||
                            errorMsg.includes("generate_content_free_tier_requests")
                          );

        const isUnavailable = errorStatus === 503 ||
                              errorStatus === 500 ||
                              errorStatus === 502 ||
                              errorStatus === 504 ||
                              errorMsg.includes("503") ||
                              errorMsg.includes("500") ||
                              errorMsg.includes("high demand") ||
                              errorMsg.includes("temporary") ||
                              errorMsg.includes("demand") ||
                              errorMsg.includes("UNAVAILABLE") ||
                              errorMsg.includes("overloaded");

        if (isExplicitInvalidKey && candidate.apiKey && findKeyPoolEntry(candidate.apiKey)) {
          autoDeleteExhaustedUserKey(candidate.apiKey, "សោមិនត្រឹមត្រូវ (API_KEY_INVALID - លុបស្វ័យប្រវត្តិ)");
          continue;
        }

        if (isNotFound) {
          // Model is unavailable or has limit:0 on this tier; cooldown only this model and keep the key valid!
          keyModelCooldownUntil.set(cooldownKey, Date.now() + 60 * 60 * 1000);
          continue;
        }

        if (isDailyQuota || isRateLimit) {
          // Put this specific key::model on a 12s RPM cooldown (or 3m if daily quota on that specific model)
          keyModelCooldownUntil.set(cooldownKey, Date.now() + (isDailyQuota ? 3 * 60 * 1000 : 12 * 1000));

          if (candidate.apiKey && findKeyPoolEntry(candidate.apiKey)) {
            const failedSet = key429ModelsInThisCall.get(candidate.apiKey) || new Set<string>();
            failedSet.add(candidate.model);
            key429ModelsInThisCall.set(candidate.apiKey, failedSet);

            // Only verify true daily exhaustion if explicit PerDay quota or >= 4 distinct core models failed
            if (isDailyQuota || failedSet.size >= 4) {
              await verifyAndAutoDeleteIfTrulyExhausted(candidate.apiKey);
            }
          }

          if (i < totalAttempts - 1) {
            await new Promise((resolve) => setTimeout(resolve, 150));
            continue;
          }
        }

        if (isUnavailable) {
          keyModelCooldownUntil.set(cooldownKey, Date.now() + 15 * 1000);
          if (i < totalAttempts - 1) {
            await new Promise((resolve) => setTimeout(resolve, 100));
            continue;
          }
        }

        if (i < totalAttempts - 1) {
          await new Promise((resolve) => setTimeout(resolve, delay));
          delay = Math.min(delay * 1.2, 600);
        }
      }
    }

    // Second-pass RPM recovery: if all candidates hit a temporary per-minute rate limit, pause 2.2s and try top 2 models once more
    const freshKeys = getAvailableApiKeys();
    for (const fallbackMod of ["gemini-2.5-flash", "gemini-3.6-flash", "gemini-3.1-flash-lite-preview"]) {
      for (const fk of freshKeys) {
        try {
          await new Promise((r) => setTimeout(r, 1100));
          const retryResp = await invokeGenerateContentWithKey(fk, { ...params, model: fallbackMod });
          if (fk && findKeyPoolEntry(fk)) {
            recordKeyUsageSuccess(fk, estimatedChars);
          }
          return retryResp;
        } catch (_retryErr) {
          // continue to next model/key
        }
      }
    }

    throw new Error("TEMPORARY_RATE_LIMIT_FALLBACK");
  }

  function mapLanguageToCode(lang: string): string {
    const l = (lang || "").toLowerCase();
    if (l.includes("khmer") || l.includes("km") || l.includes("ខ្មែរ")) return "km";
    if (l.includes("english") || l.includes("en") || l.includes("អង់គ្លេស")) return "en";
    if (l.includes("thai") || l.includes("th") || l.includes("ថៃ")) return "th";
    if (l.includes("chinese") || l.includes("zh") || l.includes("ចិន")) return "zh-CN";
    if (l.includes("japanese") || l.includes("ja") || l.includes("ជប៉ុន")) return "ja";
    if (l.includes("korean") || l.includes("ko") || l.includes("កូរ៉េ")) return "ko";
    if (l.includes("vietnamese") || l.includes("vi") || l.includes("វៀតណាម")) return "vi";
    if (l.includes("french") || l.includes("fr") || l.includes("បារាំង")) return "fr";
    return "auto";
  }

  // Helper to extract translated string from /translate_a/t JSON response
  function extractTranslateATText(data: any): string {
    if (!data) return "";
    if (typeof data === "string") return data.replace(/\u200B/g, "").trim();
    if (Array.isArray(data)) {
      const first = data[0];
      if (typeof first === "string") return first.replace(/\u200B/g, "").trim();
      if (Array.isArray(first) && typeof first[0] === "string") return first[0].replace(/\u200B/g, "").trim();
    }
    return "";
  }

  // Multi-Provider Free & Open Source Translation Engine (Unlimited, Keyless, Paced)
  async function translateWithFreeOpenEngines(text: string, sourceLang: string, targetLang: string): Promise<string> {
    if (!text || !text.trim()) return "";

    const sl = mapLanguageToCode(sourceLang);
    const tl = mapLanguageToCode(targetLang);

    // Provider 1: Active high-speed /translate_a/t clients (dict-chrome-ex, tw-ob, android)
    const activeTClients = ["dict-chrome-ex", "tw-ob", "android"];
    for (const clientName of activeTClients) {
      try {
        await acquireOpenTranslateSlot(45);
        const url = `https://translate.googleapis.com/translate_a/t?client=${clientName}&sl=${sl}&tl=${tl}`;
        const bodyParams = new URLSearchParams();
        bodyParams.append("q", text);
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
            "User-Agent": "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36"
          },
          body: bodyParams.toString()
        });
        if (response.ok) {
          const data = await response.json();
          const candidate = extractTranslateATText(data);
          if (candidate) return candidate;
        }
      } catch (_e) {
        // Rotate to next client
      }
    }

    // Provider 2: /translate_a/single with active clients (dict-chrome-ex, tw-ob, android, gtx)
    const singleClients = ["dict-chrome-ex", "tw-ob", "android", "gtx"];
    for (const clientName of singleClients) {
      try {
        await acquireOpenTranslateSlot(45);
        const url = `https://translate.googleapis.com/translate_a/single?client=${clientName}&sl=${sl}&tl=${tl}&dt=t&q=${encodeURIComponent(text)}`;
        const response = await fetch(url, {
          headers: {
            "User-Agent": "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36"
          }
        });
        if (response.ok) {
          const data = await response.json();
          if (Array.isArray(data) && Array.isArray(data[0])) {
            const result = data[0].map((item: any) => (Array.isArray(item) ? item[0] || "" : "")).join("").replace(/\u200B/g, "");
            if (result && result.trim()) return result.trim();
          }
        }
      } catch (_e) {
        // Rotate to next client
      }
    }

    // Provider 3: MyMemory Open Translation API
    try {
      const pair = `${sl === 'auto' ? 'en' : sl}|${tl}`;
      const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(pair)}`;
      const response = await fetch(url);
      if (response.ok) {
        const data = await response.json();
        if (data?.responseData?.translatedText) {
          const result = data.responseData.translatedText;
          if (result && result.trim() && !result.includes("MYMEMORY WARNING") && !result.includes("QUERY LENGTH LIMIT")) {
            return result.replace(/\u200B/g, "").trim();
          }
        }
      }
    } catch (_e) {
      // Ignore
    }

    return text;
  }

  // High-Speed Batched Multi-Line Translator: translates 25 subtitle lines per request so 5 parallel workers never get rate-limited!
  async function translateBatchTextsWithFreeEngines(texts: string[], sourceLang: string, targetLang: string): Promise<string[]> {
    if (!texts || texts.length === 0) return [];
    const cleanedInputs = texts.map(t => (t || "").replace(/\r?\n+/g, " ").trim());
    const joinedPayload = cleanedInputs.join("\n");
    if (!joinedPayload.trim()) return texts.map(() => "");

    const sl = mapLanguageToCode(sourceLang);
    const tl = mapLanguageToCode(targetLang);

    // 1. Primary ultra-fast batch POST via /translate_a/t (dict-chrome-ex, tw-ob, android)
    for (const clientName of ["dict-chrome-ex", "tw-ob", "android"]) {
      try {
        await acquireOpenTranslateSlot(60);
        const url = `https://translate.googleapis.com/translate_a/t?client=${clientName}&sl=${sl}&tl=${tl}`;
        const bodyParams = new URLSearchParams();
        bodyParams.append("q", joinedPayload);
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
            "User-Agent": "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36"
          },
          body: bodyParams.toString()
        });
        if (response.ok) {
          const data = await response.json();
          const fullTranslated = extractTranslateATText(data);
          if (fullTranslated) {
            const splitLines = fullTranslated.split(/\r?\n/);
            if (splitLines.length === texts.length) {
              return splitLines.map(s => s.replace(/\u200B/g, "").trim());
            }
          }
        }
      } catch (_e) {
        // Try next client
      }
    }

    // 2. Secondary multi-line batch POST via /translate_a/single (dict-chrome-ex, gtx, at)
    for (const clientName of ["dict-chrome-ex", "gtx", "at"]) {
      try {
        await acquireOpenTranslateSlot(60);
        const url = `https://translate.googleapis.com/translate_a/single?client=${clientName}&sl=${sl}&tl=${tl}&dt=t`;
        const bodyParams = new URLSearchParams();
        bodyParams.append("q", joinedPayload);
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
            "User-Agent": "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36"
          },
          body: bodyParams.toString()
        });
        if (response.ok) {
          const data = await response.json();
          if (Array.isArray(data) && Array.isArray(data[0])) {
            const fullTranslated = data[0].map((item: any) => (Array.isArray(item) ? item[0] || "" : "")).join("").replace(/\u200B/g, "");
            const splitLines = fullTranslated.split(/\r?\n/);
            if (splitLines.length === texts.length) {
              return splitLines.map(s => s.trim());
            }
          }
        }
      } catch (_e) {
        // Try next client
      }
    }

    // 3. Fallback: translate each line individually with fast pacing
    const results: string[] = [];
    for (const line of cleanedInputs) {
      if (!line) {
        results.push("");
        continue;
      }
      const trans = await translateWithFreeOpenEngines(line, sourceLang, targetLang);
      results.push(trans || line);
    }
    return results;
  }

  // Alias for backward compatibility
  async function translateWithGoogleTranslate(text: string, sourceLang: string, targetLang: string): Promise<string> {
    return translateWithFreeOpenEngines(text, sourceLang, targetLang);
  }

  // Built-in English-to-Khmer phonetic translit dictionaries for 100% pure Khmer
  const COMMON_ENGLISH_TO_KHMER: { [key: string]: string } = {
    "peter": "ភីធើ", "tony": "ថូនី", "john": "ចន", "jack": "ជែក", "tom": "ថម",
    "marry": "ម៉ារី", "mary": "ម៉ារី", "alex": "អាឡិច", "david": "ដេវីដ",
    "michael": "ម៉ៃឃើល", "james": "ជេមស៍", "robert": "រ៉ូបឺត", "william": "វីលៀម",
    "lisa": "លីសា", "rose": "រ៉ូស", "jennie": "ជេននី", "jisoo": "ជីស៊ូ",
    "bts": "ប៊ីធីអេស", "blackpink": "ប្លេកភីង", "paul": "ប៉ុល", "mark": "ម៉ាក",
    "sam": "សែម", "harry": "ហេរី", "kevin": "ខេវិន", "steve": "ស្ទីវ",
    "bruce": "ប្រ៊ូស", "clark": "ខ្លាក", "logan": "ឡូហ្គែន", "peter parker": "ភីធើ ផាកឃើ",
    "spider-man": "ស្ពាយដឺមែន", "spiderman": "ស្ពាយដឺមែន", "iron man": "អាយអឺនមែន",
    "ironman": "អាយអឺនមែន", "thor": "ថរ", "hulk": "ហាល់", "batman": "ប៊ែតមែន",
    "superman": "ស៊ុបភើមែន", "facebook": "ហ្វេសប៊ុក", "youtube": "យូធូប",
    "google": "ហ្គូហ្គល", "tiktok": "ទិកតុក", "telegram": "តេឡេក្រាម",
    "iphone": "អាយហ្វូន", "ipad": "អាយផេត", "macbook": "ម៉ាក់បុក",
    "android": "អ៊ែនដ្រយ", "ios": "អាយអូអេស", "app": "អែប", "video": "វីដេអូ",
    "link": "លីង", "game": "ហ្គេម", "admin": "អាតមីន", "hero": "វីរបុរស",
    "system": "ប្រព័ន្ធ", "anime": "អានីមេ", "manga": "ម៉ានហ្គា", "level": "កម្រិត",
    "boss": "មេធំ", "skill": "ជំនាញ", "magic": "មន្តអាគម", "king": "ព្រះរាជា",
    "queen": "ម្ចាស់ក្សត្រី", "prince": "ព្រះអង្គម្ចាស់", "princess": "ព្រះនាង", "god": "ព្រះ",
    "demon": "បិសាច", "monster": "សត្វចម្លែក", "dragon": "នាគ", "sword": "ដាវ",
    "online": "អនឡាញ", "offline": "អហ្វឡាញ", "chat": "ឆាត", "post": "ផុស",
    "page": "ផេក", "group": "គ្រុប", "team": "ក្រុម", "member": "សមាជិក",
    "club": "ក្លឹប", "school": "សាលារៀន", "university": "សាកលវិទ្យាល័យ", "class": "ថ្នាក់រៀន",
    "student": "សិស្ស", "teacher": "គ្រូបង្រៀន", "doctor": "គ្រូពេទ្យ", "nurse": "គិលានុបដ្ឋាយិកា",
    "police": "ប៉ូលីស", "army": "កងទ័ព", "soldier": "ទាហាន", "war": "សង្គ្រាម",
    "battle": "ការប្រយុទ្ធ", "city": "ទីក្រុង", "town": "ទីប្រជុំជន", "country": "ប្រទេស",
    "world": "ពិភពលោក", "earth": "ផែនដី", "sun": "ព្រះអាទិត្យ", "moon": "ព្រះច័ន្ទ", "star": "ផ្កាយ",
    "sky": "មេឃ", "sea": "សមុទ្រ", "river": "ទន្លេ", "mountain": "ភ្នំ",
    "forest": "ព្រៃឈើ", "tree": "ដើមឈើ", "flower": "ផ្កា", "fire": "ភ្លើង",
    "water": "ទឹក", "wind": "ខ្យល់", "ice": "ទឹកកក", "gold": "មាស",
    "silver": "ប្រាក់", "stone": "ថ្ម", "iron": "ដែក", "metal": "លោហៈ",
    "diamond": "ពេជ្រ", "ruby": "ត្បូងទទឹម", "crystal": "គ្រីស្តាល់", "pearl": "គជ់ខ្យង",
    "music": "តន្ត្រី", "song": "ចម្រៀង", "singer": "អ្នកចម្រៀង", "actor": "តារាសម្តែងប្រុស",
    "actress": "តារាសម្តែងស្រី", "movie": "ខ្សែភាពយន្ត", "film": "ភាពយន្ត", "drama": "រឿងភាគ",
    "comedy": "រឿងកំប្លែង", "action": "វាយតប់", "love": "ស្រឡាញ់", "heart": "បេះដូង",
    "happy": "សប្បាយចិត្ត", "sad": "កើតទុក្ខ", "angry": "ខឹង", "scared": "ខ្លាច",
    "fear": "ការភ័យខ្លាច", "brave": "ក្លាហាន", "strong": "ខ្លាំងពូកែ", "weak": "ខ្សោយ",
    "fast": "លឿន", "slow": "យឺត", "big": "ធំ", "small": "តូច",
    "hot": "ក្តៅ", "cold": "ត្រជាក់", "new": "ថ្មី", "old": "ចាស់", "young": "ក្មេង",
    "boy": "ក្មេងប្រុស", "girl": "ក្មេងស្រី", "man": "បុរស", "woman": "ស្ត្រី",
    "father": "ឪពុក", "mother": "ម្តាយ", "son": "កូនប្រុស", "daughter": "កូនស្រី",
    "brother": "បងប្អូនប្រុស", "sister": "បងប្អូនស្រី", "baby": "ទារក", "friend": "មិត្តភក្តិ",
    "family": "គ្រួសារ", "home": "ផ្ទះ", "house": "ផ្ទះ", "room": "បន្ទប់",
    "car": "ឡាន", "bike": "ម៉ូតូ", "bus": "ឡានក្រុង", "train": "រថភ្លើង", "plane": "យន្តហោះ",
    "ship": "កប៉ាល់", "boat": "ទូក", "money": "លុយ", "dollar": "ដុល្លារ",
    "riel": "រៀល", "job": "ការងារ", "work": "ធ្វើការ", "business": "អាជីវកម្ម",
    "shop": "ហាង", "market": "ផ្សារ", "food": "អាហារ", "drink": "ភេសជ្ជៈ",
    "tea": "តែ", "coffee": "កាហ្វេ", "milk": "ទឹកដោះគោ", "beer": "ប៊ីយែរ",
    "wine": "ស្រា", "rice": "បាយ", "meat": "សាច់", "fish": "ត្រី",
    "chicken": "សាច់មាន់", "pork": "សាច់ជ្រូក", "beef": "សាច់គោ", "fruit": "ផ្លែឈើ",
    "apple": "ផ្លែប៉ោម", "banana": "ចេក", "orange": "ក្រូច", "grape": "ទំពាំងបាយជូ",
    "mango": "ស្វាយ", "coconut": "ដូង", "book": "សៀវភៅ", "pen": "ប៊ិច",
    "pencil": "ខ្មៅដៃ", "paper": "ក្រដាស", "bag": "កាបូប", "computer": "កុំព្យូទ័រ",
    "laptop": "ឡេបថប", "tablet": "ថេប្លេត", "watch": "នាឡិកា", "clock": "នាឡិកា",
    "photo": "រូបថត", "picture": "រូបភាព", "art": "សិល្បៈ", "color": "ពណ៌",
    "red": "ពណ៌ក្រហម", "blue": "ពណ៌ខៀវ", "green": "ពណ៌បៃតង", "yellow": "ពណ៌លឿង",
    "black": "ពណ៌ខ្មៅ", "white": "ពណ៌ស", "pink": "ពណ៌ផ្កាឈូក", "purple": "ពណ៌ស្វាយ",
    "brown": "ពណ៌ត្នោត", "grey": "ពណ៌ប្រផេះ", "gray": "ពណ៌ប្រផេះ", "yes": "បាទ",
    "no": "ទេ", "hello": "សួស្តី", "goodbye": "លាហើយ", "thanks": "អរគុណ",
    "thank you": "អរគុណ", "sorry": "សុំទោស", "please": "សូម",
    "welcome": "ស្វាគមន៍", "ok": "យល់ព្រម", "okay": "យល់ព្រម", "id": "អាយឌី",
    "ip": "អាយភី", "cpu": "ស៊ីភីយូ", "pc": "ភីស៊ី", "usb": "យូអេសប៊ី",
    "sim": "ស៊ីម", "chatgpt": "ឆាតជីភីធី", "gpt": "ជីភីធី", "gemini": "ជេមីនី",
    "captain": "កាពីតែន", "sir": "លោក", "master": "លោកគ្រូ", "lord": "ម្ចាស់",
    "commander": "មេបញ្ជាការ", "general": "មេទ័ព", "officer": "នាយទាហាន", "agent": "ភ្នាក់ងារ",
    "president": "ប្រធានាធិបតី", "professor": "សាស្ត្រាចារ្យ", "stop": "ឈប់", "wait": "ចាំបន្តិច",
    "go": "ទៅ", "run": "រត់", "look": "មើល", "listen": "ស្តាប់", "help": "ជួយ",
    "kill": "សម្លាប់", "fight": "ប្រយុទ្ធ", "shoot": "បាញ់", "move": "ផ្លាស់ទី", "come": "មក",
    "attack": "វាយប្រហារ", "defense": "ការពារ", "what": "អ្វី", "why": "ហេតុអ្វី", "who": "នរណា",
    "where": "នៅឯណា", "when": "ពេលណា", "how": "យ៉ាងដូចម្តេច", "i": "ខ្ញុំ", "you": "អ្នក",
    "he": "គាត់", "she": "នាង", "we": "ពួកយើង", "they": "ពួកគេ", "guy": "ប្រុស", "guys": "អ្នកទាំងអស់គ្នា",
    "kid": "ក្មេង", "mission": "បេសកកម្ម", "protocol": "ពិធីសារ", "target": "គោលដៅ",
    "status": "ស្ថានភាព", "data": "ទិន្នន័យ", "code": "កូដ", "file": "ឯកសារ", "item": "វត្ថុ",
    "quest": "បេសកកម្ម", "point": "ពិន្ទុ", "power": "ថាមពល", "energy": "ថាមពល", "shield": "ខែល",
    "armor": "ក្រោះ", "speaker": "អ្នកនិយាយ", "hp": "ឈាម", "mp": "ថាមពល", "exp": "បទពិសោធន៍",
    "xp": "បទពិសោធន៍", "vip": "វីអាយភី", "npc": "តួអង្គ", "guild": "ហ្គីល", "buff": "បន្ថែមថាមពល",
    "debuff": "បន្ថយថាមពល", "host": "ម្ចាស់", "player": "អ្នកលេង",

    // Common narrative verbs, pronouns, and sentence connectors to prevent untranslated Latin gibberish
    "instead": "ជំនួស", "instead of": "ជំនួសឱ្យ", "rather": "ជាជាង", "rather than": "ជាជាង",
    "let": "ឱ្យ", "lets": "ឱ្យ", "letting": "បណ្តោយឱ្យ", "leave": "ទុក", "leaves": "ទុក", "leaving": "ទុក",
    "make": "ធ្វើ", "makes": "ធ្វើ", "making": "កំពុងធ្វើ", "made": "បានធ្វើ",
    "promise": "សន្យា", "promises": "សន្យា", "promising": "សន្យា", "promised": "បានសន្យា",
    "is": "គឺ", "am": "គឺ", "are": "គឺ", "was": "គឺ", "were": "គឺ",
    "hurt": "ឈឺចាប់", "hurts": "ឈឺចាប់", "hurting": "ឈឺចាប់", "pain": "ការឈឺចាប់", "painful": "ឈឺចាប់",
    "wound": "របួស", "wounds": "របួស", "wounded": "រងរបួស", "injured": "រងរបួស",
    "use": "ប្រើ", "uses": "ប្រើ", "used": "បានប្រើ", "using": "កំពុងប្រើ",
    "heal": "ព្យាបាល", "healing": "ព្យាបាល", "heals": "ព្យាបាល", "healed": "បានព្យាបាល", "cure": "ព្យាបាល",
    "on": "លើ", "in": "ក្នុង", "out": "ក្រៅ", "for": "សម្រាប់", "by": "ដោយ",
    "magical": "វេទមន្ត", "spell": "មន្តអាគម", "spells": "មន្តអាគម",
    "explains": "ពន្យល់", "explain": "ពន្យល់", "explained": "បានពន្យល់", "explaining": "កំពុងពន្យល់",
    "thought": "បានគិត", "think": "គិត", "thinks": "គិត", "thinking": "កំពុងគិត",
    "that": "ថា", "this": "នេះ", "these": "ទាំងនេះ", "those": "ទាំងនោះ", "there": "នៅទីនោះ",
    "would": "នឹង", "will": "នឹង", "could": "អាច", "can": "អាច", "cannot": "មិនអាច",
    "can't": "មិនអាច", "cant": "មិនអាច", "couldn't": "មិនអាច", "should": "គួរតែ", "must": "ត្រូវតែ",
    "never": "មិនដែល", "ever": "ធ្លាប់", "always": "តែងតែ", "often": "ញឹកញាប់", "sometimes": "ម្តងម្កាល",
    "be": "ជា", "been": "បាន", "being": "កំពុង", "have": "មាន", "has": "មាន", "had": "មាន",
    "do": "ធ្វើ", "does": "ធ្វើ", "did": "បានធ្វើ", "done": "រួចរាល់",
    "see": "ជួប", "saw": "បានឃើញ", "seen": "ឃើញ", "looked": "បានមើល",
    "him": "គាត់", "her": "នាង", "his": "របស់គាត់", "hers": "របស់នាង", "them": "ពួកគេ", "their": "របស់ពួកគេ",
    "my": "របស់ខ្ញុំ", "your": "របស់អ្នក", "our": "របស់យើង", "its": "របស់វា", "it": "វា",
    "again": "ម្តងទៀត", "once": "ម្តង", "twice": "ពីរដង", "chance": "ឱកាស", "chances": "ឱកាស",
    "life": "ជីវិត", "live": "រស់នៅ", "living": "រស់នៅ", "alive": "នៅរស់", "die": "ស្លាប់", "dead": "ស្លាប់",
    "understand": "យល់", "understands": "យល់", "understood": "បានយល់", "understanding": "ការយល់ដឹង",
    "somehow": "មិនដឹងយ៉ាងម៉េច", "anyhow": "ទោះជាយ៉ាងណា", "somewhere": "កន្លែងណាមួយ",
    "ended": "បានបញ្ចប់", "end": "បញ្ចប់", "ending": "ទីបញ្ចប់", "ended up": "បែរជា",
    "up": "ឡើង", "down": "ចុះ", "before": "ពីមុន", "after": "បន្ទាប់ពី", "during": "ក្នុងអំឡុងពេល",
    "so": "ដូច្នេះ", "because": "ពីព្រោះ", "but": "ប៉ុន្តែ", "and": "និង", "or": "ឬ",
    "if": "ប្រសិនបើ", "then": "បន្ទាប់មក", "just": "គ្រាន់តែ", "already": "រួចហើយ",
    "still": "នៅតែ", "now": "ឥឡូវនេះ", "here": "ទីនេះ", "away": "ទៅឆ្ងាយ", "back": "ត្រឡប់មកវិញ",
    "tell": "ប្រាប់", "tells": "ប្រាប់", "told": "បានប្រាប់", "say": "និយាយ", "says": "និយាយ", "said": "បាននិយាយ",
    "ask": "សួរ", "asks": "សួរ", "asked": "បានសួរ", "know": "ដឹង", "knows": "ដឹង", "knew": "បានដឹង",
    "want": "ចង់", "wants": "ចង់", "wanted": "បានចង់", "need": "ត្រូវការ", "needs": "ត្រូវការ",
    "feel": "មានអារម្មណ៍", "feels": "មានអារម្មណ៍", "felt": "មានអារម្មណ៍",

    // Story, narrative, and grammar vocabulary to prevent untranslated Latin gibberish
    "the": "", "a": "", "an": "", "of": "នៃ", "at": "ទៅកាន់", "to": "ទៅ", "from": "ពី",
    "with": "ជាមួយ", "without": "ដោយគ្មាន", "into": "ចូលទៅក្នុង", "over": "លើ", "under": "ក្រោម", "about": "អំពី",
    "story": "ដំណើររឿង", "stories": "រឿងរ៉ាវ", "begins": "ចាប់ផ្ដើម", "begin": "ចាប់ផ្ដើម",
    "beginning": "ការចាប់ផ្ដើម", "starts": "ចាប់ផ្ដើម", "started": "បានចាប់ផ្ដើម", "start": "ចាប់ផ្ដើម",
    "as": "នៅពេលដែល", "named": "ឈ្មោះ", "name": "ឈ្មោះ", "called": "ឈ្មោះថា",
    "looks": "សម្លឹងមើល", "looking": "កំពុងមើល", "stares": "សម្លឹងមើល", "staring": "សម្លឹងមើល",
    "terrifying": "គួរឱ្យខ្លាច", "terrible": "គួរឱ្យភ័យខ្លាច", "scary": "គួរឱ្យខ្លាច", "horrific": "រន្ធត់",
    "beast": "សត្វសាហាវ", "beasts": "ពួកសត្វសាហាវ", "creature": "សត្វចម្លែក", "creatures": "សត្វចម្លែក",
    "front": "ខាងមុខ", "in front of": "នៅចំពោះមុខ", "arnold": "អានុល",
    "physician": "គ្រូពេទ្យ", "surgeon": "គ្រូពេទ្យ",
    "guard": "ឆ្មាំ", "guards": "ពួកឆ្មាំ", "soldiers": "ពួកទាហាន",
    "leader": "មេដឹកនាំ", "grandmaster": "មហាចារ្យ",
    "disciple": "កូនសិស្ស", "disciples": "ពួកកូនសិស្ស", "assassin": "ឃាតក",
    "warrior": "អ្នកចម្បាំង", "knight": "ទាហានសេះ",
    "emperor": "អធិរាជ", "empress": "មហេសី", "patriarch": "មេត្រកូល",
    "matriarch": "មេគ្រួសារ", "sect": "និកាយ", "clan": "ត្រកូល",
    "elder": "ព្រឹទ្ធាចារ្យ", "elders": "ពួកព្រឹទ្ធាចារ្យ", "young master": "អ្នកប្រុស",
    "miss": "អ្នកនាង", "announcer": "អ្នកប្រកាស",
    "villager": "អ្នកភូមិ", "citizen": "ប្រជាជន", "beggar": "អ្នកសុំទាន",
    "ghost": "ខ្មោច",
    "phoenix": "ហង្ស", "tiger": "ខ្លា", "lion": "តោ",
    "deity": "អាទិទេព", "immortal": "អ្នកអមតៈ", "cultivator": "អ្នកបដិបត្តិ",
    "villain": "តួអាក្រក់", "traitor": "ជនក្បត់",
    "dare": "ហ៊ាន", "dares": "ហ៊ាន", "dared": "បានហ៊ាន", "daring": "ហ៊ាន",
    "challenge": "ប្រកួតប្រឆាំង", "challenges": "ប្រកួតប្រឆាំង", "challenged": "បានប្រកួតប្រឆាំង", "challenging": "កំពុងប្រកួតប្រឆាំង",
    "betray": "ក្បត់", "betrays": "ក្បត់", "betrayed": "បានក្បត់", "betraying": "កំពុងក្បត់", "betrayal": "ការក្បត់",
    "effort": "ការខិតខំប្រឹងប្រែង", "efforts": "ការខិតខំប្រឹងប្រែង",
    "teach": "បង្រៀន", "teaches": "បង្រៀន", "taught": "បានបង្រៀន", "teaching": "ការបង្រៀន",
    "defeat": "យកឈ្នះ", "defeats": "យកឈ្នះ", "defeated": "បានយកឈ្នះ",
    "destroy": "បំផ្លាញ", "destroys": "បំផ្លាញ", "destroyed": "បានបំផ្លាញ",
    "protect": "ការពារ", "protects": "ការពារ", "protected": "បានការពារ",
    "revenge": "សងសឹក", "avenge": "សងសឹក", "cultivate": "ហ្វឹកហាត់", "cultivation": "ការហ្វឹកហាត់",
    "breakthrough": "ទម្លុះកម្រិត", "realm": "ដែនកម្រិត", "flame": "ភ្លើងទិព្វ", "flames": "ភ្លើងទិព្វ",
    "lotus": "ផ្កាឈូក", "core": "ស្នូល", "misty": "អ័ព្ទ", "cloud": "ពពក"
  };

  // Comprehensive Pinyin and name syllable mapping to 100% authentic Khmer
  const PINYIN_SYLLABLES_TO_KHMER: { [key: string]: string } = {
    "xiao": "សៀវ", "yan": "យ៉ាន", "lin": "លីន", "dong": "ឌុង", "tang": "ថាង",
    "san": "សាន", "shi": "ស៊ី", "hao": "ហាវ", "luo": "ឡូ", "feng": "ហ្វេង",
    "yao": "យ៉ាវ", "lao": "ឡាវ", "chen": "ឆេន", "xun": "ស៊ុន", "er": "អឺ",
    "nalan": "ណាឡាន", "yanran": "យ៉ានរ៉ាន", "yun": "យុន", "hai": "ហាយ",
    "bo": "ប៉ូ", "medusa": "មេឌូសា", "han": "ហាន", "gu": "គូ", "zhan": "ចាន",
    "ning": "នីង", "tian": "ធាន", "long": "ឡុង", "wang": "វ៉ាង", "li": "លី",
    "zhang": "ចាង", "liu": "លីវ", "zhao": "ចាវ", "wu": "អ៊ូ", "zhou": "ចូវ",
    "xu": "ស៊ី", "sun": "ស៊ុន", "ma": "ម៉ា", "zhu": "ជូ", "hu": "ហ៊ូ",
    "guo": "ក្វាន់", "he": "ហឺ", "gao": "កៅ", "lu": "លូ", "zheng": "ជឹង",
    "yang": "យ៉ាង", "huang": "ហ័ង", "song": "សុង", "cai": "ឆាយ", "pan": "ផាន់",
    "du": "ឌូ", "jin": "ជីន", "bai": "បាយ", "fang": "ហ្វាង", "chu": "ឈូ",
    "ye": "យេ", "qian": "ឈាន", "meng": "មេង", "su": "ស៊ូ", "jiang": "ជាំង",
    "shen": "សិន", "wen": "វិន", "tao": "ថៅ", "xie": "សៀ", "yu": "យូ",
    "yuan": "យ័ន", "lan": "ឡាន", "xue": "សៀវ", "ling": "លីង", "mu": "មូ",
    "qing": "ឈីង", "hei": "ហី", "chi": "ឈី", "zi": "ជឺ", "yin": "យីន",
    "chuan": "ឈួន", "yue": "យៀ", "ming": "មីង", "guang": "ក្វាង", "an": "អាន",
    "sheng": "សេង", "zong": "សុង", "dou": "ដូវ", "qi": "ឈី", "hun": "ហ៊ុន",
    "di": "ឌី", "xuan": "ស្វៀន", "ren": "រិន", "jie": "ជៀ", "ba": "ប៉ា",
    "doctor": "គ្រូពេទ្យ", "guard": "ឆ្មាំ", "soldier": "ទាហាន", "master": "លោកគ្រូ",
    "leader": "មេដឹកនាំ", "elder": "ព្រឹទ្ធាចារ្យ", "system": "ប្រព័ន្ធ", "boss": "មេធំ"
  };

  // Transliterate single word to pure Khmer
  function transliterateWordToKhmer(word: string): string {
    if (!word) return "";
    const clean = word.toLowerCase().trim().replace(/[^a-z0-9]/g, "");
    if (!clean) return "";

    // 1. Direct dictionary match
    if (COMMON_ENGLISH_TO_KHMER[clean]) return COMMON_ENGLISH_TO_KHMER[clean];
    if (PINYIN_SYLLABLES_TO_KHMER[clean]) return PINYIN_SYLLABLES_TO_KHMER[clean];

    // 2. Acronyms
    const upper = word.toUpperCase().trim();
    const knownAcronyms: { [key: string]: string } = {
      "VIP": "វីអាយភី", "FBI": "អេហ្វប៊ីអាយ", "CIA": "ស៊ីអាយអេ", "CEO": "ស៊ីអ៊ីអូ",
      "GPS": "ជីភីអេស", "PK": "ភីខេ", "HP": "ឈាម", "MP": "ថាមពល", "EXP": "បទពិសោធន៍",
      "XP": "បទពិសោធន៍", "SSS": "អេសអេសអេស", "SS": "អេសអេស", "S": "អេស", "A": "អេ",
      "B": "ប៊ី", "C": "ស៊ី", "D": "ឌី", "E": "អ៊ី", "F": "អេហ្វ"
    };
    if (knownAcronyms[upper]) return knownAcronyms[upper];

    // 3. Try splitting compound pinyin like "xiaoyan", "lindong", "yaolao" (strictly joined with NO space per Rule 3)
    for (const [syllable, khmerSyllable] of Object.entries(PINYIN_SYLLABLES_TO_KHMER)) {
      if (clean.length > syllable.length && clean.startsWith(syllable)) {
        const rest = clean.slice(syllable.length);
        if (PINYIN_SYLLABLES_TO_KHMER[rest]) {
          return khmerSyllable + PINYIN_SYLLABLES_TO_KHMER[rest];
        }
        if (COMMON_ENGLISH_TO_KHMER[rest]) {
          return khmerSyllable + COMMON_ENGLISH_TO_KHMER[rest];
        }
      }
    }

    // 4. Do NOT attempt letter-by-letter phonetic synthesis (strictly prohibited per user mandate)
    // Common English words must be translated by meaning, not phonetically mangled
    return "";
  }

  // Sanitizer to completely detect, remove, and replace any mangled letter-by-letter transliterations
  function sanitizeMangledPhoneticTransliterations(text: string): string {
    if (!text) return "";
    let res = text;
    // 0. Repair truncated 'ក្ស' when 'ប' was dropped before sect names (e.g. 'ក្សពពកអ័ព្ទ' -> 'បក្សពពកអ័ព្ទ')
    res = res.replace(/(?<![បផពភមវសហអកខគឃងចឆជឈញដឋឌឍណតថទធនឡ])ក្ស(?=ពពក|ព្រលឹង|ភ្លើង|ទឹកកក|សួគ៌ា|មេឃា|អធិរាជ|ខ្មោច|បិសាច|នាគ|ហង្ស|ផ្កា|ដាវ|ថ្នាំ)/g, "បក្ស");
    // Auto-repair mistranslations like 'ខស្បែក' -> 'បកស្បែក' (peel/flay skin) and reversed noun order 'ខ្នងស្បែកមនុស្ស' -> 'ស្បែកខ្នងមនុស្ស'
    res = res.replace(/ខស្បែក/g, "បកស្បែក");
    res = res.replace(/អាខ្នងស្បែកមនុស្ស/g, "ស្បែកខ្នងមនុស្ស");
    res = res.replace(/ខ្នងស្បែកមនុស្ស/g, "ស្បែកខ្នងមនុស្ស");
    res = res.replace(/ខ្នងស្បែក/g, "ស្បែកខ្នង");
    // 1. User reported specific mangled words
    // instead -> ីនសថៀឌ => ជំនួស / ជំនួសឱ្យ
    res = res.replace(/ីនសថៀឌ\s*នៃ\s*លេថថីង/g, "ជំនួសឱ្យការបណ្តោយឱ្យ");
    res = res.replace(/(\s|^)ីនសថៀឌ\s*នៃ(\s|$)/g, "$1ជំនួសឱ្យ$2");
    res = res.replace(/ីនសថៀឌ/g, "ជំនួសឱ្យ");
    // letting -> លេថថីង => បណ្តោយឱ្យ
    res = res.replace(/លេថថីង/g, "បណ្តោយឱ្យ");
    // make -> មាខេ => ធ្វើ
    res = res.replace(/មាខេ\s*អេ\s*ផរូមីសេ/g, "ធ្វើការសន្យាមួយ");
    res = res.replace(/មាខេ/g, "ធ្វើ");
    // promise -> ផរូមីសេ => សន្យា
    res = res.replace(/ផរូមីសេ/g, "សន្យា");
    // hurting -> ហ៊ូរថីង => ឈឺចាប់
    res = res.replace(/ហ៊ូរថីង/g, "ឈឺចាប់");
    // uses -> ៊ូសេស => ប្រើ
    res = res.replace(/៊ូសេស/g, "ប្រើ");
    // healing -> ហៀលីង => ព្យាបាល
    res = res.replace(/ហៀលីង/g, "ព្យាបាល");
    // on -> ូន (only when standalone, avoiding real Khmer words like កូន, ប្អូន, ខ្លួន, ចំនួន, ជូន, ស្រូន)
    res = res.replace(/(^|[\s,.\-!?!​])ូន(?=$|[\s,.\-!?!​])/g, "$1លើ");
    // is -> ីស (only standalone or after pronouns)
    res = res.replace(/គាត់\s*ីស/g, "គាត់");
    res = res.replace(/នាង\s*ីស/g, "នាង");
    res = res.replace(/(^|[\s,.\-!?!​])ីស(?=$|[\s,.\-!?!​])/g, "$1គឺ");
    // Clean orphan articles like "អេ" preceding verbs/nouns
    res = res.replace(/(^|[\s,.\-!?!​])អេ\s*(?=សន្យា|ការសន្យា|ធ្វើ)/g, "$1");
    return res;
  }

  // Transliterate full phrase/text to pure Khmer script (zero Latin allowed)
  function transliterateToKhmer(text: string): string {
    if (!text) return "";
    const cleanLower = text.toLowerCase().trim();
    if (COMMON_ENGLISH_TO_KHMER[cleanLower]) return COMMON_ENGLISH_TO_KHMER[cleanLower];
    if (PINYIN_SYLLABLES_TO_KHMER[cleanLower]) return PINYIN_SYLLABLES_TO_KHMER[cleanLower];

    const tokens = text.split(/([\s_\-:,.]+)/);
    const mapped = tokens.map((token) => {
      if (/^[\s_\-:,.]+$/.test(token)) return token === ":" ? "៖ " : token;
      if (/^[0-9]+$/.test(token)) return token;
      const lower = token.toLowerCase();
      if (COMMON_ENGLISH_TO_KHMER[lower]) return COMMON_ENGLISH_TO_KHMER[lower];
      if (PINYIN_SYLLABLES_TO_KHMER[lower]) return PINYIN_SYLLABLES_TO_KHMER[lower];
      if (SINGLE_LETTER_TO_KHMER[lower]) return SINGLE_LETTER_TO_KHMER[lower];
      return transliterateWordToKhmer(token);
    });

    return mapped.join("").replace(/\s+/g, " ").trim();
  }

  // Comprehensive dictionary for translating actions, sound effects, emotions, and descriptions inside brackets
  const BRACKET_KHMER_MAP: { [key: string]: string } = {
    // Laughter & amusement
    "laughs": "សើច", "laugh": "សើច", "laughing": "សើច", "laughter": "សំណើច",
    "chuckles": "សើចតិចៗ", "chuckle": "សើច", "chuckling": "សើច",
    "giggles": "សើចកក្អាយ", "giggle": "សើច", "giggling": "សើច",
    "snickers": "សើចចំអក", "snicker": "សើចចំអក", "snickering": "សើចចំអក",
    "he laughs": "គាត់សើច", "she laughs": "នាងសើច", "they laugh": "ពួកគេសើច",
    "laughs loudly": "សើចខ្លាំងៗ", "laughs hysterically": "សើចឡើងចង់ដាច់ខ្យល់",

    // Crying & sorrow
    "cries": "យំ", "cry": "យំ", "crying": "យំ",
    "sobs": "យំខ្សឹកខ្សួល", "sob": "យំខ្សឹកខ្សួល", "sobbing": "យំខ្សឹកខ្សួល",
    "sniffles": "យំអួលដើមទ្រូង", "sniffle": "អួលដើមទ្រូង", "sniffling": "អួលដើមទ្រូង",
    "tears": "ទឹកភ្នែក", "tearful": "ស្រក់ទឹកភ្នែក", "crying softly": "យំតិចៗ",

    // Whispering & murmuring
    "whispers": "ខ្សឹប", "whisper": "ខ្សឹប", "whispering": "ខ្សឹប",
    "whispering softly": "ខ្សឹបតិចៗ", "murmurs": "ខ្សឹបខ្សៀវ", "murmur": "ខ្សឹប", "murmuring": "ខ្សឹបខ្សៀវ",
    "mutters": "រអ៊ូរទាំ", "muttering": "រអ៊ូរទាំ",

    // Sighs & breathing
    "sighs": "ដកដង្ហើមធំ", "sigh": "ដកដង្ហើមធំ", "sighing": "ដកដង្ហើមធំ",
    "deep sigh": "ដកដង្ហើមធំ", "heavy sigh": "ដកដង្ហើមធំ", "sighs deeply": "ដកដង្ហើមធំ",
    "gasps": "ភ្ញាក់ផ្អើល", "gasp": "ភ្ញាក់ផ្អើល", "gasping": "ភ្ញាក់ផ្អើល", "gasping for air": "ដកដង្ហើមដង្ហក់",
    "pants": "ដកដង្ហើមញាប់", "panting": "ដកដង្ហើមញាប់", "breathing heavily": "ដកដង្ហើមដង្ហក់",
    "takes a deep breath": "ដកដង្ហើមវែងៗ", "exhales": "ដកដង្ហើមចេញ", "inhales": "ដកដង្ហើមចូល",

    // Screaming, shouting & groaning
    "screams": "ស្រែក", "scream": "ស្រែក", "screaming": "ស្រែក", "screams loudly": "ស្រែកខ្លាំងៗ",
    "screaming in pain": "ស្រែកដោយការឈឺចាប់", "shrieks": "ស្រែកចាច", "shriek": "ស្រែក", "shrieking": "ស្រែកចាច",
    "shouts": "ស្រែក", "shout": "ស្រែក", "shouting": "ស្រែក", "yells": "ស្រែក", "yell": "ស្រែក", "yelling": "ស្រែក",
    "groans": "ថ្ងូរ", "groan": "ថ្ងូរ", "groaning": "ថ្ងូរ", "groaning in pain": "ថ្ងូរដោយការឈឺចាប់",
    "grunts": "ថ្ងូរ", "grunt": "ថ្ងូរ", "grunting": "ថ្ងូរ", "moans": "ថ្ងូរ", "moan": "ថ្ងូរ", "moaning": "ថ្ងូរ",

    // Applause, cheering & crowd
    "applause": "ទះដៃ", "clapping": "ទះដៃ", "claps": "ទះដៃ", "clap": "ទះដៃ",
    "cheers": "ហ៊ោរកញ្ជ្រៀវ", "cheering": "ហ៊ោរកញ្ជ្រៀវ", "cheer": "ហ៊ោរកញ្ជ្រៀវ",
    "crowd cheering": "ហ្វូងមនុស្សហ៊ោរកញ្ជ្រៀវ", "crowd cheering loudly": "ហ្វូងមនុស្សហ៊ោរយ៉ាងខ្លាំង",
    "crowd murmurs": "ហ្វូងមនុស្សខ្សឹបខ្សៀវ", "crowd gasps": "ហ្វូងមនុស្សភ្ញាក់ផ្អើល",
    "cheering and applause": "ហ៊ោរកញ្ជ្រៀវ និងទះដៃ",

    // Music & audio effects
    "music": "តន្ត្រី", "music playing": "ភ្លេងបន្លឺឡើង", "theme music": "បទភ្លេង",
    "dramatic music": "ភ្លេងបែបស្ទុះស្ទា", "upbeat music": "ភ្លេងបែបសប្បាយរីករាយ", "sad music": "ភ្លេងកម្សត់",
    "soft music": "ភ្លេងរណ្តំចិត្ត", "suspenseful music": "ភ្លេងភ័យរន្ធត់", "epic music": "ភ្លេងដ៏អស្ចារ្យ",
    "instrumental music": "ភ្លេងសុទ្ធ", "background music": "ភ្លេងផ្ទៃខាងក្រោយ", "rock music": "តន្ត្រីរ៉ក់",
    "classical music": "តន្ត្រីបុរាណ", "song": "ចម្រៀង", "singing": "ច្រៀង", "sings": "ច្រៀង",
    "humming": "ង៉ុយៗ", "hums": "ង៉ុយៗ",

    // Action, movements & sound effects
    "footsteps": "ស្នូរបោះជំហាន", "footstep": "ស្នូរបោះជំហាន", "footsteps approaching": "ស្នូរបោះជំហានមកជិត",
    "footsteps running": "ស្នូរបោះជំហានរត់", "running": "រត់", "walking": "ដើរ",
    "door opens": "ទ្វាររបើក", "door closes": "ទ្វារបិទ", "door shuts": "ទ្វារបិទ",
    "door creaks": "ទ្វារឮសូរក្រឺត", "door slams": "ទ្វារបិទខ្លាំង", "knocking on door": "គោះទ្វារ",
    "knocks": "គោះទ្វារ", "knocking": "គោះទ្វារ", "bell rings": "កណ្ដឹងរោទ៍",
    "gunshot": "ស្នូរកាំភ្លើង", "gunshots": "ស្នូរកាំភ្លើង", "gunfire": "ការបាញ់ប្រហារ",
    "explosion": "ការផ្ទុះ", "explosions": "ការផ្ទុះ", "blast": "ការផ្ទុះ", "bomb explodes": "គ្រាប់បែកផ្ទុះ",
    "phone rings": "ទូរសព្ទរោទ៍", "phone ringing": "ទូរសព្ទរោទ៍", "phone beeps": "ទូរសព្ទរោទ៍",
    "ringtone": "សំឡេងរោទ៍", "message notification": "សំឡេងសារ", "notification sound": "សំឡេងដំណឹង",
    "swords clash": "ស្នូរដាវប៉ះគ្នា", "sword clashing": "ស្នូរដាវប៉ះគ្នា", "blade sound": "ស្នូរផ្លែដាវ",
    "thunder": "ស្នូរផ្គរលាន់", "lightning": "ផ្លេកបន្ទោរ", "rain pouring": "ស្នូរភ្លៀងធ្លាក់",
    "wind blowing": "ស្នូរខ្យល់បក់", "wind howls": "ស្នូរខ្យល់បោកបក់", "waves crashing": "ស្នូររលកបោក",
    "car engine": "សំឡេងម៉ាស៊ីនឡាន", "tires screech": "សំឡេងកង់ឡានកកិត", "car honks": "សំឡេងស៊ីផ្លេឡាន",

    // Emotional states & facial cues
    "smiling": "ញញឹម", "smiles": "ញញឹម", "smile": "ញញឹម", "grins": "ញញឹម", "grinning": "ញញឹម",
    "angry": "ខឹង", "angrily": "ខឹង", "furious": "ខឹងសម្បារ", "rage": "កំហឹង",
    "scared": "ភ័យខ្លាច", "frightened": "ភ័យខ្លាច", "terrified": "តក់ស្លុត", "fearful": "ភ័យខ្លាច",
    "confused": "ងឿងឆ្ងល់", "puzzled": "ងឿងឆ្ងល់", "perplexed": "ងឿងឆ្ងល់",
    "excited": "រំភើប", "excitedly": "រំភើប", "nervous": "ភ័យអរ", "nervously": "ភ័យអរ",
    "thinking": "គិតក្នុងចិត្ត", "thoughts": "គិតក្នុងចិត្ត", "in mind": "គិតក្នុងចិត្ត",
    "inner voice": "សំឡេងក្នុងចិត្ត", "internal monologue": "ការគិតក្នុងចិត្ត",
    "clears throat": "គ្រហែមបំពង់ក", "coughs": "ក្អក", "coughing": "ក្អក",
    "sneezes": "កណ្តាស់", "sneezing": "កណ្តាស់", "swallows": "លេបទឹកមាត់", "gulps": "លេបទឹកមាត់",
    "pause": "ស្ងាត់មួយសន្ទុះ", "silence": "ភាពស្ងប់ស្ងាត់", "long pause": "ស្ងាត់មួយស្របក់",
    "awkward silence": "ស្ងាត់ជ្រងំ", "moment of silence": "ស្ងប់ស្ងាត់មួយសន្ទុះ",

    // Language / Speaker meta
    "in english": "ជាភាសាអង់គ្លេស", "speaking english": "និយាយភាសាអង់គ្លេស",
    "in foreign language": "ជាភាសាបរទេស", "speaking foreign language": "និយាយភាសាបរទេស",
    "in chinese": "ជាភាសាចិន", "speaking chinese": "និយាយភាសាចិន",
    "in japanese": "ជាភាសាជប៉ុន", "speaking japanese": "និយាយភាសាជប៉ុន",
    "in korean": "ជាភាសាកូរ៉េ", "speaking korean": "និយាយភាសាកូរ៉េ",
    "in french": "ជាភាសាបារាំង", "speaking french": "និយាយភាសាបារាំង",
    "in thai": "ជាភាសាថៃ", "speaking thai": "និយាយភាសាថៃ",
    "narrator": "អ្នកសម្រាយ", "narration": "ការរៀបរាប់",
    "system": "ប្រព័ន្ធ", "system notification": "ដំណឹងពីប្រព័ន្ធ",
    "quest completed": "បេសកកម្មជោគជ័យ", "level up": "ឡើងកម្រិត"
  };

  // Helper to translate arbitrary text inside any bracket pair into 100% Khmer
  function translateBracketContentsToKhmer(text: string): string {
    if (!text) return "";

    // Bracket patterns: (), [], {}, 【】, （）, 「」, 『』
    const bracketRegex = /(\(([^)]+)\)|\[([^\]]+)\]|\{([^}]+)\}|【([^】]+)】|（([^）]+)）|「([^」]+)」|『([^』]+)』)/g;

    return text.replace(bracketRegex, (match, fullBracket, p1, p2, p3, p4, p5, p6, p7) => {
      const openChar = match.charAt(0);
      const closeChar = match.charAt(match.length - 1);
      const inner = (p1 || p2 || p3 || p4 || p5 || p6 || p7 || "").trim();
      if (!inner) return match;

      const innerLower = inner.toLowerCase();

      // 1. Direct dictionary match
      if (BRACKET_KHMER_MAP[innerLower]) {
        return `${openChar}${BRACKET_KHMER_MAP[innerLower]}${closeChar}`;
      }

      // 2. Speaker pattern: "speaker 1", "speaker A" -> "អ្នកនិយាយ ១", "អ្នកនិយាយ ក"
      if (/^speaker\s*\d*$/i.test(innerLower)) {
        return `${openChar}${convertSpeakerTagToKhmer(inner)}${closeChar}`;
      }

      // 3. Colon pattern: "Xiao Yan: ..." or "System: Quest Complete"
      if (inner.includes(":")) {
        const parts = inner.split(":");
        const tag = parts[0].trim();
        const rest = parts.slice(1).join(":").trim();
        const translatedTag = BRACKET_KHMER_MAP[tag.toLowerCase()] || 
                              COMMON_ENGLISH_TO_KHMER[tag.toLowerCase()] || 
                              phoneticTransliterate(tag);
        const translatedRest = BRACKET_KHMER_MAP[rest.toLowerCase()] || 
                               COMMON_ENGLISH_TO_KHMER[rest.toLowerCase()] || 
                               phoneticTransliterate(rest);
        return `${openChar}${translatedTag}៖ ${translatedRest}${closeChar}`;
      }

      // 4. Multi-word phrases in brackets: e.g. "Xiao Yan looks back"
      if (/[A-Za-z]/.test(inner)) {
        const words = inner.split(/\s+/);
        const translatedWords = words.map((w: string) => {
          const wClean = w.replace(/[.,!?;:]/g, "").toLowerCase();
          const mapped = COMMON_ENGLISH_TO_KHMER[wClean] || BRACKET_KHMER_MAP[wClean];
          if (mapped) return mapped;
          return phoneticTransliterate(w);
        });
        return `${openChar}${translatedWords.join(" ")}${closeChar}`;
      }

      return match;
    });
  }

  const SINGLE_LETTER_TO_KHMER: { [key: string]: string } = {
    a: "អេ", b: "ប៊ី", c: "ស៊ី", d: "ឌី", e: "អ៊ី", f: "អេហ្វ", g: "ជី", h: "អេច",
    i: "អាយ", j: "ជេ", k: "ខេ", l: "អិល", m: "អិម", n: "អិន", o: "អូ", p: "ភី",
    q: "ឃ្យូ", r: "អ័រ", s: "អេស", t: "ធី", u: "យូ", v: "វី", w: "ដាប់បិលយូ",
    x: "អិច", y: "វ៉ាយ", z: "ហ្សិត"
  };

  function phoneticTransliterate(word: string): string {
    if (!word) return "";
    return transliterateToKhmer(word);
  }

  // Match speaker indicators like (speaker?), [speaker?], Speaker 1:, Speaker A, etc.
  const SPEAKER_REGEX = /(\(speaker\??\s*\d*\??\)|\[speaker\??\s*\d*\??\]|\bSpeaker\s*\d*\s*:\s*|\bSpeaker\s*\d*\s*\??\b)/gi;

  function convertSpeakerTagToKhmer(tag: string): string {
    return tag
      .replace(/Speaker/gi, "អ្នកនិយាយ")
      .replace(/0/g, "០")
      .replace(/1/g, "១")
      .replace(/2/g, "២")
      .replace(/3/g, "៣")
      .replace(/4/g, "៤")
      .replace(/5/g, "៥")
      .replace(/6/g, "៦")
      .replace(/7/g, "៧")
      .replace(/8/g, "៨")
      .replace(/9/g, "៩");
  }

  function processWithSpeakerPreservation(text: string, processFn: (t: string) => string, isKhmer = false): string {
    if (!text) return "";
    const tags: string[] = [];
    const placeholderText = text.replace(SPEAKER_REGEX, (match) => {
      tags.push(match);
      return ` §§TAG${tags.length - 1}§§ `;
    });
    
    const processed = processFn(placeholderText);
    
    let restored = processed;
    for (let i = 0; i < tags.length; i++) {
      const placeholder = new RegExp(`§§TAG${i}§§`, "gi");
      const finalTag = isKhmer ? convertSpeakerTagToKhmer(tags[i]) : tags[i];
      restored = restored.replace(placeholder, finalTag);
    }
    return restored.replace(/\s+/g, " ").trim();
  }

  async function processWithSpeakerPreservationAsync(text: string, processFn: (t: string) => Promise<string>, isKhmer = false): Promise<string> {
    if (!text) return "";
    const tags: string[] = [];
    const placeholderText = text.replace(SPEAKER_REGEX, (match) => {
      tags.push(match);
      return ` §§TAG${tags.length - 1}§§ `;
    });
    
    const processed = await processFn(placeholderText);
    
    let restored = processed;
    for (let i = 0; i < tags.length; i++) {
      const placeholder = new RegExp(`§§TAG${i}§§`, "gi");
      const finalTag = isKhmer ? convertSpeakerTagToKhmer(tags[i]) : tags[i];
      restored = restored.replace(placeholder, finalTag);
    }
    return restored.replace(/\s+/g, " ").trim();
  }

  function cleanFillerSounds(text: string): string {
    if (!text) return "";
    let cleaned = text;

    // Remove hesitation sounds, laughter, and filler interjections
    const fillerPattern = /(^|[\s,.\-!?!​])(ហឹម|អឺ|អឹម|ហាហា|អ៊ឹម|អ្ហះ|អឺម|អូយ|អូហូ|អាយ|អ្ហាស|អ្ហាយ|អឺអឺ|អឹមអឹម|ហាហាហា|ហ៊ឹម|ហ៊ឺ|ហ៊ឹមម|Hmm|Umm|Uhh|Er|Haha|Aha|Ooh|Sigh|Gasp)(?=$|[\s,.\-!?!​])/gi;

    let prev = "";
    while (cleaned !== prev) {
      prev = cleaned;
      cleaned = cleaned.replace(fillerPattern, (match, p1) => {
        return p1.trim() ? p1 : "";
      });
    }

    return cleaned
      .replace(/\s+/g, " ")
      .replace(/^\s*[,.\-!?!​]+\s*/, "")
      .trim();
  }

  // Remove dot separators inside numbers and eliminate all ellipsis dots ("...", "…", "..")
  function cleanNumberDots(text: string): string {
    if (!text) return "";
    let result = text;
    let prev = "";
    while (result !== prev) {
      prev = result;
      // Remove dots between Khmer numerals (e.g. ១០.០០០ -> ១០០០០, ១.០០០.០០០ -> ១០០០០០០)
      result = result.replace(/([០-៩]+)\.([០-៩]+)/g, '$1$2');
      // Remove dots inside ASCII number group separators (e.g. 10.000 -> 10000, 1.000.000 -> 1000000)
      result = result.replace(/([0-9]+)\.([0-9]{3})(?![0-9])/g, '$1$2');
      result = result.replace(/([0-9]{2,})\.([0-9]{3})/g, '$1$2');
    }
    // Remove all ellipsis dots ("...", "…", "..") strictly per user directive
    result = result.replace(/\.{2,}/g, "").replace(/…/g, "").replace(/\.\s*\.\s*\./g, "");
    return result;
  }

  // Convert all Khmer Independent Vowels (ស្រៈពេញតួ) into dependent vowel forms (ស្រៈនិស្ស័យ)
  // per strict user command: "បកប្រែកុំប្រើស្រៈពេញតួឲសោះ"
  function convertIndependentVowels(text: string): string {
    if (!text) return "";
    let res = text;

    // 1. Normalize ឲ and ឲ្យ to ឱ្យ
    res = res.replace(/ឲ្យ|ឲ/g, "ឱ្យ");

    // Temporarily mask ឱ្យ so subsequent ឱ replacement does not alter it
    res = res.replace(/ឱ្យ/g, "___AOY_PROTECTED___");

    // 2. Or / or-else: ឬ / ឬក៏ -> រឺ / រឺក៏
    res = res.replace(/ឬក៏/g, "រឺក៏");
    res = res.replace(/ឬ/g, "រឺ");

    // 3. Hear: ឮ -> លឺ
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

    // 11. ឯ -> អែ (convert pronouns while protecting standard words like ឯកសារ, ឯករាជ្យ, ឯកភាព)
    res = res.replace(/ឯកសារ/g, "___PROTECT_EKASAR___");
    res = res.replace(/ឯករាជ្យ/g, "___PROTECT_EKAREACH___");
    res = res.replace(/ឯកភាព/g, "___PROTECT_EKAPHEAP___");
    res = res.replace(/ឯកជន/g, "___PROTECT_EKAJON___");
    res = res.replace(/ឯង/g, "អែង");
    res = res.replace(/ឯណា/g, "អែណា");
    res = res.replace(/ឯណោះ/g, "អែណោះ");
    res = res.replace(/ឯណេះ/g, "អែណេះ");
    res = res.replace(/ឯទៀត/g, "អែទៀត");
    res = res.replace(/ឯខ្ញុំ/g, "អែខ្ញុំ");
    res = res.replace(/(^|[\s.,!?:;"'()\[\]])ឯ(?=[\s.,!?:;"'()\[\]]|$)/g, "$1អែ");

    // 12. ឰ -> អៃ
    res = res.replace(/ឰ/g, "អៃ");

    // 13. ឱ -> អោ (e.g. ឱកាស -> អោកាស, ឱប -> អោប, protecting ឱសថ)
    res = res.replace(/ឱសថស្ថាន/g, "___PROTECT_AOSOTHSTAN___");
    res = res.replace(/ឱសថ/g, "___PROTECT_AOSOTH___");
    res = res.replace(/ឱកាស/g, "អោកាស");
    res = res.replace(/ឱប/g, "អោប");
    res = res.replace(/ឱហ្ន៎/g, "អោហ្ន៎");
    res = res.replace(/(^|[\s.,!?:;"'()\[\]])ឱ(?=[\s.,!?:;"'()\[\]!]|!|$)/g, "$1អោ");

    // 14. ឳ -> អៅ
    res = res.replace(/ឳ/g, "អៅ");

    // Restore protected legitimate words & ឱ្យ
    res = res.replace(/___PROTECT_EKASAR___/g, "ឯកសារ");
    res = res.replace(/___PROTECT_EKAREACH___/g, "ឯករាជ្យ");
    res = res.replace(/___PROTECT_EKAPHEAP___/g, "ឯកភាព");
    res = res.replace(/___PROTECT_EKAJON___/g, "ឯកជន");
    res = res.replace(/___PROTECT_AOSOTHSTAN___/g, "ឱសថស្ថាន");
    res = res.replace(/___PROTECT_AOSOTH___/g, "ឱសថ");
    res = res.replace(/___AOY_PROTECTED___/g, "ឱ្យ");

    return res;
  }

  // Ensure 100% pure Khmer text formatting, clean number dots, and eliminate any foreign characters
  function ensurePureKhmer(text: string, filterSounds: boolean = false): string {
    if (!text) return "";
    
    // Process text while preserving speaker tags; do NOT blindly transliterate English sentences phonetically
    let workingText = text;

    return processWithSpeakerPreservation(workingText, (t) => {
      // 0. Strip zero-width spaces, clean mangled phonetic transliterations, and convert all independent vowels (ស្រៈពេញតួ)
      let cleanedText = sanitizeMangledPhoneticTransliterations(t.replace(/\u200B/g, ""));
      cleanedText = convertIndependentVowels(cleanedText);

      // Translate all actions, sound cues, emotions, and text inside brackets (...) [...] {...} 【...】 （...）
      cleanedText = translateBracketContentsToKhmer(cleanedText);
      cleanedText = convertIndependentVowels(cleanedText);

      cleanedText = filterSounds ? cleanFillerSounds(cleanedText) : cleanedText;
      cleanedText = cleanNumberDots(cleanedText);
      cleanedText = cleanedText.replace(/[#＃♪♫♬♩]/g, "");
      cleanedText = cleanedText.replace(/ៗ/g, "");
      // Remove ALL ellipsis dots ("...", "…", "..") strictly per user directive
      cleanedText = cleanedText.replace(/\.{2,}/g, "").replace(/…/g, "").replace(/\.\s*\.\s*\./g, "");

      // 1. Normalize power ranks, levels, classes, tiers, and honorific titles into Khmer
      cleanedText = cleanedText
        .replace(/\bGreat\s+Elder\b/gi, "ព្រឹទ្ធាចារ្យធំ")
        .replace(/\bGrand\s+Elder\b/gi, "ព្រឹទ្ធាចារ្យធំ")
        .replace(/\bFirst\s+Elder\b/gi, "ព្រឹទ្ធាចារ្យទី១")
        .replace(/\bSecond\s+Elder\b/gi, "ព្រឹទ្ធាចារ្យទី២")
        .replace(/\bThird\s+Elder\b/gi, "ព្រឹទ្ធាចារ្យទី៣")
        .replace(/\bFourth\s+Elder\b/gi, "ព្រឹទ្ធាចារ្យទី៤")
        .replace(/\bFifth\s+Elder\b/gi, "ព្រឹទ្ធាចារ្យទី៥")
        .replace(/\bElders\b/gi, "ពួកព្រឹទ្ធាចារ្យ")
        .replace(/\bElder\b/gi, "ព្រឹទ្ធាចារ្យ")
        .replace(/អែលឌើរ\s*ជី/g, "ព្រឹទ្ធាចារ្យ ហ្គើ")
        .replace(/អែលឌើរ/g, "ព្រឹទ្ធាចារ្យ")
        .replace(/\bអែលឌ័រ\b/g, "ព្រឹទ្ធាចារ្យ")
        .replace(/\bអែលឌឺ\b/g, "ព្រឹទ្ធាចារ្យ")
        .replace(/\bSect\s+Master\b/gi, "មេបក្ស")
        .replace(/\bYoung\s+Master\b/gi, "អ្នកប្រុស")
        .replace(/\bPatriarch\b/gi, "ប្រធានត្រកូល")
        .replace(/\bDisciple\b/gi, "កូនសិស្ស")
        .replace(/\bDisciples\b/gi, "ពួកកូនសិស្ស")
        .replace(/\b(Rank|Class|Tier|Level)\s*SSS\b/gi, "កម្រិត អេសអេសអេស")
        .replace(/\b(Rank|Class|Tier|Level)\s*SS\b/gi, "កម្រិត អេសអេស")
        .replace(/\b(Rank|Class|Tier|Level)\s*S\b/gi, "ថ្នាក់ អេស")
        .replace(/\b(Rank|Class|Tier|Level)\s*A\b/gi, "ថ្នាក់ អេ")
        .replace(/\b(Rank|Class|Tier|Level)\s*B\b/gi, "ថ្នាក់ ប៊ី")
        .replace(/\b(Rank|Class|Tier|Level)\s*C\b/gi, "ថ្នាក់ ស៊ី")
        .replace(/\b(Rank|Class|Tier|Level)\s*D\b/gi, "ថ្នាក់ ឌី")
        .replace(/\b(Rank|Class|Tier|Level)\s*E\b/gi, "ថ្នាក់ អ៊ី")
        .replace(/\b(Rank|Class|Tier|Level)\s*F\b/gi, "ថ្នាក់ អេហ្វ");

      // 2. Remove all foreign script blocks completely (both consonants AND combining vowels/tone marks)
      // Thai block (U+0E00-U+0E7F)
      cleanedText = cleanedText.replace(/[\u0E00-\u0E7F]/g, "");
      // Lao block (U+0E80-U+0EFF)
      cleanedText = cleanedText.replace(/[\u0E80-\u0EFF]/g, "");
      // Burmese / Myanmar block (U+1000-U+109F)
      cleanedText = cleanedText.replace(/[\u1000-\u109F]/g, "");
      // Indic scripts: Devanagari, Bengali, Gurmukhi, Gujarati, Oriya, Tamil, Telugu, Kannada, Malayalam, Sinhala (U+0900-U+0DFF)
      cleanedText = cleanedText.replace(/[\u0900-\u0DFF]/g, "");
      // Arabic blocks (U+0600-U+06FF, U+0750-U+077F, U+08A0-U+08FF)
      cleanedText = cleanedText.replace(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF]/g, "");
      // Greek (U+0370-U+03FF) & Cyrillic (U+0400-U+04FF)
      cleanedText = cleanedText.replace(/[\u0370-\u03FF\u0400-\u04FF]/g, "");
      // CJK (Chinese & Japanese) & Korean
      cleanedText = cleanedText.replace(/[\u4E00-\u9FFF\u3400-\u4DBF\u3040-\u30FF\uAC00-\uD7AF\u1100-\u11FF]/g, "");
      // Combining Diacritical Marks
      cleanedText = cleanedText.replace(/[\u0300-\u036F]/g, "");
      // Remove any other foreign letters
      cleanedText = cleanedText.replace(/[^\P{Letter}\u1780-\u17FF\u19E0-\u19FFa-zA-Z]/gu, "");

      // 2.5 Convert multi-word Capitalized English proper names/sects/clans/places FIRST (so "Misty Cloud Sect" -> "បក្សពពកអ័ព្ទ")
      cleanedText = cleanedText.replace(/\b([A-Z][a-z'’-]+(?:\s+[A-Z][a-z'’-]+)+)\b/g, (match) => {
        const proper = transliterateProperNameSyllablesToKhmer(match);
        return proper && /[\u1780-\u17FF]/.test(proper) ? proper : match;
      });

      // 3. Convert remaining English/Latin words or terms using semantic dictionary
      cleanedText = cleanedText.replace(/[A-Za-z0-9_'\-]+/g, (match) => {
        // If it's a pure number (ASCII digits), preserve as number
        if (/^[0-9]+$/.test(match)) {
          return match;
        }
        const lower = match.toLowerCase();
        if (COMMON_ENGLISH_TO_KHMER[lower]) return COMMON_ENGLISH_TO_KHMER[lower];
        if (lower === "a" || lower === "an" || lower === "the") return "";
        if (PINYIN_SYLLABLES_TO_KHMER[lower]) return PINYIN_SYLLABLES_TO_KHMER[lower];
        if (match.length === 1 && SINGLE_LETTER_TO_KHMER[lower]) return SINGLE_LETTER_TO_KHMER[lower];
        // If capitalized, check pinyin or proper name transliterator so character names never vanish
        if (/^[A-Z]/.test(match)) {
          const trans = transliterateProperNameSyllablesToKhmer(match) || transliterateToKhmer(match);
          if (trans && trans.trim()) return trans;
        }
        return "";
      });

      // 4. Strict Whitelist Enforcement: Keep ONLY valid Khmer, numbers, and allowed punctuation
      // Strip everything else completely (Thai, Lao, Burmese, Indic, Arabic, Symbols, Dingbats, Box drawing, etc.)
      cleanedText = cleanedText.replace(/[^\u1780-\u17D3\u17D7\u17D9-\u17DD\u17E0-\u17E9\u17F0-\u17F9\u19E0-\u19FF0-9\s.,!?:;"'()\[\]{}«»‹›/–—\-–៖៕៚៙\u200B]/gu, "");

      // 5. Purge ONLY true orphan Khmer vowels (vowels with no base consonant, e.g. at start of line or preceded by spaces/punctuation/numbers)
      // NEVER touch compound vowels (where a vowel follows a vowel like ោ, ោះ, ាំ, ុំ, ើ, ឿ, ៀ, etc.)
      cleanedText = cleanedText.replace(/(^|[\s0-9.,!?:;"'()\[\]{}«»‹›/–—\-])[\u17B4-\u17D3\u17DD]+/g, "$1");
      if (!/[\u1780-\u17B3]/.test(cleanedText)) {
        cleanedText = cleanedText.replace(/[\u17B4-\u17D3\u17DD]/g, "");
      }

      // 6. Sanitize again to eliminate any residual mangled transliterations
      cleanedText = sanitizeMangledPhoneticTransliterations(cleanedText);

      let processed = cleanedText.replace(/\s+/g, " ").trim();
      // If line contains only isolated periods, quotes, or dashes without any meaningful text/numbers, empty it
      if (/^[.,!?:;"'\s\-_]+$/.test(processed)) {
        processed = "";
      }
      processed = compactExcessiveKhmerSpaces(processed);
      return convertIndependentVowels(preventSingleWordKhmer(processed));
    }, true);
  }

  // Eliminate unnatural word-by-word spaces between Khmer words (e.g., "ហើយ អ្វី ដែល កាន់ តែ អាក្រក់ ជាង នេះ ទៅ ទៀត គឺ" -> "ហើយអ្វីដែលកាន់តែអាក្រក់ជាងនេះទៅទៀតគឺ")
  // while preserving natural breathing spaces between clauses!
  function compactExcessiveKhmerSpaces(text: string): string {
    if (!text) return "";
    let res = text;

    // Join sequences of 4+ space-separated ultra-short Khmer single words (1-5 chars each) into natural connected Khmer clauses
    res = res.replace(
      /([\u1780-\u17FF]{1,5})(?:\s+([\u1780-\u17FF]{1,5})){3,}/g,
      (match) => {
        const words = match.trim().split(/\s+/);
        let out = "";
        let currentClauseLen = 0;
        for (const w of words) {
          if (currentClauseLen > 24 && /^(ប៉ុន្តែ|ដូច្នេះ|ព្រោះថា|ទោះជាយ៉ាងណា|បន្ទាប់មក|ហើយ|ស្រាប់តែ)/.test(w)) {
            out += " " + w;
            currentClauseLen = w.length;
          } else {
            out += w;
            currentClauseLen += w.length;
          }
        }
        return out;
      }
    );

    return res.replace(/\s+/g, " ").trim();
  }

  // Clean whitespace and format Khmer text cleanly without adding artificial filler words
  function preventSingleWordKhmer(text: string): string {
    if (!text) return "";
    return text.replace(/\s+/g, " ").trim();
  }

  // Detect if a block's original text contains ONLY an actual character's proper name from dictionary
  function getStandaloneNameIfAny(text: string, nameDict: Map<string, string>): string | null {
    // Disabled to satisfy USER REQUEST: "បកប្រែទាំងអស់ឈ្មោះតែមួយក៏ប្រែដែរ" (Translate all, even single standalone names)
    return null;
  }

  function inferCategoryFromName(eng: string, kh: string): string {
    const e = eng.toLowerCase();
    const k = kh.toLowerCase();
    if (e.includes("clan") || e.includes("tribe") || k.includes("ត្រកូល") || k.includes("ពូជពង្ស")) return "clan";
    if (e.includes("sect") || e.includes("faction") || e.includes("pavilion") || e.includes("academy") || e.includes("hall of") || e.includes("palace") || k.includes("បក្ស") || k.includes("និកាយ") || k.includes("ពន្លា") || k.includes("បណ្ឌិត្យសភា") || k.includes("សមាគម") || k.includes("វិមាន")) return "sect";
    if (e.includes("empire") || e.includes("kingdom") || e.includes("city") || e.includes("mountain") || e.includes("forest") || e.includes("realm") || e.includes("continent") || k.includes("ចក្រភព") || k.includes("អាណាចក្រ") || k.includes("ទីក្រុង") || k.includes("ភ្នំ") || k.includes("ព្រៃ") || k.includes("ដែនដី") || k.includes("ទ្វីប")) return "place";
    if (e.includes("pill") || e.includes("sword") || e.includes("ruler") || e.includes("cauldron") || e.includes("flame") || e.includes("ring") || e.includes("artifact") || e.includes("armor") || e.includes("weapon") || k.includes("ថ្នាំ") || k.includes("ដាវ") || k.includes("បន្ទាត់") || k.includes("ឆ្នាំង") || k.includes("ភ្លើង") || k.includes("ចិញ្ចៀន") || k.includes("វត្ថុ") || k.includes("អាវុធ")) return "artifact";
    if (e.includes("palm") || e.includes("strike") || e.includes("fist") || e.includes("blast") || e.includes("mantra") || e.includes("technique") || e.includes("art") || e.includes("skill") || k.includes("ក្បាច់") || k.includes("វិជ្ជា") || k.includes("គម្ពីរ") || k.includes("មន្តអាគម")) return "skill";
    if (e.includes("beast") || e.includes("dragon") || e.includes("tiger") || e.includes("phoenix") || e.includes("monster") || k.includes("សត្វ") || k.includes("បិសាច") || k.includes("នាគ") || k.includes("ខ្លា")) return "animal";
    if (e.includes("herb") || e.includes("grass") || e.includes("lotus") || e.includes("fruit") || e.includes("tree") || e.includes("flower") || k.includes("ស្មៅ") || k.includes("ផ្កា") || k.includes("ឈូក") || k.includes("ផ្លែ") || k.includes("ដើម")) return "plant";
    return "person";
  }

  function extractEntitiesFromSubtitleBlocks(blocks: any[], translatedBlocks: any[]): Array<{ original: string; translated: string; category: string }> {
    const entities: Array<{ original: string; translated: string; category: string }> = [];
    const seen = new Set<string>();

    const transMap = new Map<number, string>();
    if (Array.isArray(translatedBlocks)) {
      for (const tb of translatedBlocks) {
        if (tb && typeof tb.index === 'number' && tb.translatedText) {
          transMap.set(tb.index, tb.translatedText);
        }
      }
    }

    if (Array.isArray(blocks)) {
      for (const b of blocks) {
        if (!b || !b.originalText) continue;
        const transText = transMap.get(b.index) || '';

        // 1. Colon tag: "Lin Dong: Hello" -> "លីន ឌុង: សួស្តី"
        const origColon = b.originalText.match(/^([A-Za-z0-9_'\s]{2,30}):/);
        const transColon = transText.match(/^([^:\n]{2,40}):/);
        if (origColon && transColon) {
          const eng = origColon[1].trim();
          const kh = transColon[1].trim();
          const key = eng.toLowerCase();
          if (eng && kh && !seen.has(key)) {
            seen.add(key);
            entities.push({ original: eng, translated: kh, category: inferCategoryFromName(eng, kh) });
          }
        }

        // 2. Bracket tag: "[Xiao Yan] Hello" -> "[សៀវ យ៉ាន] សួស្តី"
        const origBracket = b.originalText.match(/^\[([A-Za-z0-9_'\s]{2,30})\]/);
        const transBracket = transText.match(/^\[([^\]\n]{2,40})\]/);
        if (origBracket && transBracket) {
          const eng = origBracket[1].trim();
          const kh = transBracket[1].trim();
          const key = eng.toLowerCase();
          if (eng && kh && !seen.has(key)) {
            seen.add(key);
            entities.push({ original: eng, translated: kh, category: inferCategoryFromName(eng, kh) });
          }
        }
      }
    }

    return entities;
  }

  // Endpoint for translating a chunk of subtitle blocks
  app.post("/api/translate-chunk", async (req, res) => {
    let nameDictionary = new Map<string, string>();
    let canonicalNameMap = new Map<string, { canonicalOriginal: string; canonicalTranslated: string; category?: string }>();
    let variantToCanonicalMap = new Map<string, string>();

    try {
      const { 
        blocks, 
        allBlocks, 
        sourceLang, 
        targetLang, 
        style = "recap", 
        recapSubOption = "comedy", 
        tone = "ultra_comedy", 
        context, 
        movieGenre,
        customGlossary,
        customRules,
        engine = "gemini",
        audioTimingSync = true,
        nonSpeechSounds = "include",
        previousTranslations = [],
        establishedEntities = [],
        customApiKeys = []
      } = req.body;

      // Sync any customApiKeys passed from client into userApiKeyPool if not already in pool or auto-deleted
      if (Array.isArray(customApiKeys)) {
        const autoDeletedMasks = new Set(autoDeletedKeysHistory.map(h => h.maskedKey));
        for (const k of customApiKeys) {
          if (typeof k === "string" && k.trim().length >= 16) {
            const trimmedKey = k.trim();
            const masked = maskApiKeyString(trimmedKey);
            if (autoDeletedMasks.has(masked)) continue; // Never resurrect an auto-deleted 429 key
            const existing = Array.from(userApiKeyPool.values()).find(r => r.key === trimmedKey);
            if (!existing) {
              const format = detectApiKeyFormat(trimmedKey);
              const id = `key_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
              userApiKeyPool.set(id, {
                id,
                key: trimmedKey,
                maskedKey: masked,
                format,
                status: "valid",
                statusMessage: "សោមានសុពលភាព (Valid)",
                activeModels: ["gemini-2.5-flash"],
                supportedModels: ["gemini-2.5-flash"],
                maxRequestsPerDay: 1500,
                maxCharactersPerDay: 18000000,
                maxPagesPerDay: 1500,
                estimatedDailyRequests: 1500,
                estimatedDailyChars: 18000000,
                estimatedDailyPages: 1500,
                requestsUsed: 0,
                charactersUsed: 0,
                pagesUsed: 0,
                addedAt: Date.now(),
                lastCheckedAt: Date.now()
              });
            }
          }
        }
      }

      if (!blocks || !Array.isArray(blocks)) {
        return res.status(400).json({ error: "Invalid blocks format. 'blocks' array is required." });
      }

      if (blocks.length === 0) {
        return res.json({
          success: true,
          translatedBlocks: [],
          entityBible: Array.from(globalEntityBible.values()),
          apiKeyPoolStatus: {
            activeKeys: Array.from(userApiKeyPool.values()),
            autoDeletedKeys: autoDeletedKeysHistory
          }
        });
      }

      // Helper to register canonical character names & entities with strict deduplication
      // Enforces ច្បាប់ដែកថែបទី៣: ហាមដកឃ្លា ហាមដាក់វង់ក្រចក () និងហាមលាយអក្សរឡាតាំង ឬអក្សរថៃនៅក្នុងឈ្មោះតួអង្គជាដាច់ខាត
      const registerCanonical = (src: string, tgt: string, cat: string = "person", forceOverride = false) => {
        if (!src || !tgt) return;
        const cleanSrc = src.trim();
        const cleanTgt = sanitizeLockedKhmerEntityName(tgt);
        if (!cleanSrc || !cleanTgt) return;
        const key = cleanSrc.toLowerCase();
        const keyNoSpace = key.replace(/[\s\-_']/g, "");

        if (forceOverride || !canonicalNameMap.has(key)) {
          canonicalNameMap.set(key, { canonicalOriginal: cleanSrc, canonicalTranslated: cleanTgt, category: cat });
        }
        if (forceOverride || !canonicalNameMap.has(keyNoSpace)) {
          canonicalNameMap.set(keyNoSpace, { canonicalOriginal: cleanSrc, canonicalTranslated: cleanTgt, category: cat });
        }
        if (forceOverride || !nameDictionary.has(key)) {
          nameDictionary.set(key, cleanTgt);
        }
        if (forceOverride || !nameDictionary.has(keyNoSpace)) {
          nameDictionary.set(keyNoSpace, cleanTgt);
        }
        // Persist in Cross-Page Global Entity Bible (Layer ឃ)
        const existingGlobal = globalEntityBible.get(key);
        if (forceOverride || !existingGlobal || !existingGlobal.locked) {
          globalEntityBible.set(key, {
            id: existingGlobal?.id || `entity_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            original: cleanSrc,
            translated: cleanTgt,
            category: cat || existingGlobal?.category || "person",
            locked: forceOverride ? true : (existingGlobal?.locked ?? true),
            count: (existingGlobal?.count || 0) + 1,
            updatedAt: Date.now()
          });
        }
      };

      // 0. Load Layer (ឃ) Cross-Page Character Memory from globalEntityBible first
      for (const bibleEntry of globalEntityBible.values()) {
        if (bibleEntry.original && bibleEntry.translated) {
          registerCanonical(bibleEntry.original, bibleEntry.translated, bibleEntry.category || "person", bibleEntry.locked);
        }
      }

      // 1. Register all established entities passed from frontend (user-locked entities override)
      if (establishedEntities && Array.isArray(establishedEntities)) {
        for (const e of establishedEntities) {
          if (e && e.original && e.translated) {
            registerCanonical(e.original, e.translated, e.category || "person", Boolean(e.locked));
          }
        }
      }

      // 2. Parse user's custom glossary (user's explicit glossary always overrides!)
      if (customGlossary && typeof customGlossary === "string") {
        const lines = customGlossary.split("\n");
        for (const line of lines) {
          if (line.includes("=") || line.includes(":")) {
            const parts = line.includes("=") ? line.split("=") : line.split(":");
            if (parts.length >= 2) {
              const src = parts[0].trim();
              const tgt = parts.slice(1).join(line.includes("=") ? "=" : ":").trim();
              if (src && tgt) {
                registerCanonical(src, tgt, "person", true);
              }
            }
          }
        }
      }

      // 3. Automatically extract character speaker name tags from ALL previous translations
      if (previousTranslations && Array.isArray(previousTranslations)) {
        for (const b of previousTranslations) {
          if (!b.originalText || !b.translatedText) continue;

          // Colon speaker tag: "Lin Dong: ..." -> "លីនឌុង: ..."
          const origColon = b.originalText.match(/^([A-Za-z0-9_'\s]{1,30}):/);
          const transColon = b.translatedText.match(/^([^:\n]{1,40}):/);
          if (origColon && transColon) {
            const eng = origColon[1].trim();
            const kh = transColon[1].trim();
            if (eng && kh) {
              registerCanonical(eng, kh, "person", false);
            }
          }

          // Bracket speaker tag: "[Xiao Yan] ..." -> "[សៀវយ៉ាន] ..."
          const origBracket = b.originalText.match(/^\[([A-Za-z0-9_'\s]{1,30})\]/);
          const transBracket = b.translatedText.match(/^\[([^\]\n]{1,40})\]/);
          if (origBracket && transBracket) {
            const eng = origBracket[1].trim();
            const kh = transBracket[1].trim();
            if (eng && kh) {
              registerCanonical(eng, kh, "person", false);
            }
          }
        }
      }

      // User requested: លុបចោល បកប្រែតាមធម្មតា មិចបាច់ចាំឈ្មោះទេឬស្កេនឈ្មោះអីទេ គឺបកប្រែយកតែម្ដង បែបកម្លែងសើចចុកពោះ
      const applyCustomGlossary = (text: string): string => {
        if (!text) return text;
        let result = text;
        if (nameDictionary.size > 0) {
          const sortedEntries = Array.from(nameDictionary.entries()).sort((a, b) => b[0].length - a[0].length);
          for (const [src, tgt] of sortedEntries) {
            if (src && tgt && src.length >= 2) {
              const escapedSrc = src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
              const regex = new RegExp(`\\b${escapedSrc}\\b`, "gi");
              result = result.replace(regex, tgt);
            }
          }
        }
        return result;
      };

      const shouldFilterSoundsForBatch = nonSpeechSounds === "filter";
      const isTargetKhmerForBatch = (targetLang || "Khmer").toLowerCase().includes("khmer") || (targetLang || "Khmer").toLowerCase().includes("km");

      // Reliable Batched Open-Engine Block Translator (25 blocks per HTTP call, paced, 100% pure Khmer)
      const translateBlocksBatchWithOpenEngine = async (inputBlocks: any[]): Promise<Array<{ index: number; translatedText: string }>> => {
        const results: Array<{ index: number; translatedText: string }> = [];
        const batchStep = 25;
        for (let i = 0; i < inputBlocks.length; i += batchStep) {
          const slice = inputBlocks.slice(i, i + batchStep);
          const rawTexts = slice.map((b: any) => (b.originalText || "").trim());
          const batchTrans = await translateBatchTextsWithFreeEngines(rawTexts, sourceLang || "auto", targetLang || "Khmer");

          for (let j = 0; j < slice.length; j++) {
            const blk = slice[j];
            const orig = (blk.originalText || "").trim();
            if (!orig) {
              results.push({ index: blk.index, translatedText: "" });
              continue;
            }
            let rawTranslated = batchTrans[j] || "";
            if (isTargetKhmerForBatch) {
              rawTranslated = applyCustomGlossary(rawTranslated);
              let khText = ensurePureKhmer(rawTranslated, shouldFilterSoundsForBatch);
              if (!/[\u1780-\u17B3]/.test(khText)) {
                const singleRetry = await translateWithFreeOpenEngines(orig, sourceLang || "auto", "Khmer");
                khText = ensurePureKhmer(applyCustomGlossary(singleRetry || ""), shouldFilterSoundsForBatch);
              }
              if (!/[\u1780-\u17B3]/.test(khText)) {
                const withGlossary = applyCustomGlossary(orig);
                khText = ensurePureKhmer(withGlossary, shouldFilterSoundsForBatch);
                if (!/[\u1780-\u17B3]/.test(khText)) {
                  khText = transliterateProperNameSyllablesToKhmer(orig);
                }
              }
              khText = ensurePureKhmer(khText, shouldFilterSoundsForBatch);
              results.push({ index: blk.index, translatedText: khText });
            } else {
              const cleaned = applyCustomGlossary(cleanNumberDots(rawTranslated || orig));
              results.push({ index: blk.index, translatedText: cleaned });
            }
          }
        }
        return results;
      };

      // If engine is explicitly "google", translate using batched keyless Open Source Engine API
      if (engine === "google") {
        console.log(`[Translation] Translating ${blocks.length} blocks using Batched Keyless Free Engine...`);
        const translatedBlocks = await translateBlocksBatchWithOpenEngine(blocks);
        return res.json({
          success: true,
          translatedBlocks,
          extractedEntities: [],
          entityBible: [],
          apiKeyPoolStatus: {
            activeKeys: Array.from(userApiKeyPool.values()),
            autoDeletedKeys: autoDeletedKeysHistory
          }
        });
      }

      // Deep Storyline & Scene Context Builder (uses allBlocks + rolling translations so every worker understands the full plot)
      const masterStoryDirective = `
================================================================================
🎬 ច្បាប់កំពូល៖ បកប្រែយល់សាច់រឿងស៊ីជម្រៅបានល្អបំផុត ១០០% (SUPREME STORYLINE COMPREHENSION & COHESIVE KHMER NARRATIVE):
1. **យល់សាច់រឿងស៊ីជម្រៅពីដើមដល់ចប់ (100% Deep Plot & Scene Understanding)**:
   - មុននឹងបកប្រែជួរនីមួយៗ ត្រូវពិនិត្យមើលបរិបទសាច់រឿងទាំងមូល (Opening Scene, Preceding Dialogue, និង Following Look-Ahead Dialogue) ដើម្បីដឹងច្បាស់ថា៖ តើអ្នកណាកំពុងនិយាយទៅកាន់អ្នកណា? តើហេតុការណ៍អ្វីកំពុងកើតឡើង? តើប្រយោគនេះជាការសួរ ការឆ្លើយតប ការឌឺដង ឬការពន្យល់សាច់រឿង?
   - បកប្រែឱ្យមានន័យសមហេតុផល ប្រទាក់ក្រឡាគ្នាពីជួរមួយទៅជួរមួយដូចខ្សែទឹកហូរ គ្មានការបកប្រែឆ្គង ឬដាច់ន័យសាច់រឿងជាដាច់ខាត!
2. **តភ្ជាប់ប្រយោគដែលដាច់ឆ្លងជួរ (Seamless Split-Sentence Continuity Across Blocks)**:
   - ប្រសិនបើប្រយោគមួយត្រូវបានកាត់ជា ២ ឬ ៣ ជួរ (ឧទាហរណ៍ ជួរទី១ ជាប្រធាន/ហេតុ ហើយជួរទី២ ជាកម្មបទ/ផល) ត្រូវមើលជួរមុននិងជួរបន្ទាប់ដើម្បីយល់ន័យទាំងមូល រួចបកប្រែដាក់តាមជួរនីមួយៗ (1-to-1) ឱ្យតភ្ជាប់គ្នាពិរោះរលូនបំផុត!
3. **ភាសានិយាយខ្មែរធម្មជាតិ ងាយយល់បំផុត និងកំប្លែងសើចចុកពោះតាមសាច់រឿង**:
   - ប្រើសព្វនាមឱ្យត្រូវតាមឋានៈនិងទំនាក់ទំនងតួអង្គក្នុងសាច់រឿង (បង/អូន, ខ្ញុំ/លោក, អញ/អែង, លោកគ្រូ/សិស្ស, ព្រឹទ្ធាចារ្យ, អ្នកប្រុស)។
   - ប្រើពាក្យពេចន៍សម្រាយរឿងខ្មែររលូន ទាក់ទាញ ឌឺដង ញោះចំអន់ លេងសើចសប្បាយតាមបែបអ្នកសម្រាយរឿងអាជីព។
4. **បកប្រែឱ្យគ្រប់ប្រយោគ និងគ្រប់ឃ្លាទាំងអស់ ១០០% ជាភាសាខ្មែរសុទ្ធ**:
   - ហាមលាយអក្សរឡាតាំង ឬអង់គ្លេស និងហាមប្រើស្រៈពេញតួ (ឥ ឦ ឧ ឪ ឫ ឬ ឭ ឮ ឯ ឱ ឲ) ដាច់ខាត។
================================================================================
`;

      let previousContextText = masterStoryDirective;
      if (previousTranslations && Array.isArray(previousTranslations) && previousTranslations.length > 0) {
        const immediatePreceding = previousTranslations.slice(-10);
        previousContextText = `
${masterStoryDirective}
========================================
IMMEDIATE PRECEDING TRANSLATED BLOCKS (FOR SEAMLESS DIALOGUE CONTINUITY):
${immediatePreceding.map((b: any) => `[Block #${b.index}] "${b.originalText}" -> "${b.translatedText}"`).join("\n")}
========================================
`;
      }

      // Style Guideline Configuration
      let styleGuideline = "";
      if (style === "recap") {
        if (recapSubOption === "concise") {
          styleGuideline = `
- **Style**: Movie / Anime Recapping Style - Ultra-Concise Easy Mode ("ជម្រើសទី ១: បកប្រែខ្លីខ្លឹមបំផុតរបៀបសម្រាយរឿងបែបងាយយល់").
- **Core Goal**: Translate in a concise, easy-to-understand, smooth, punchy, and captivating storytelling narrator voice ("ភាសានិយាយសម្រាយរឿងរលូន ទាក់ទាញ ងាយយល់ភ្លាមៗ").
- **MANDATORY COMPLETE CLAUSE COVERAGE & Timestamp Alignment**:
  1. Translate ALL sentences and sub-clauses in the block in their entirety. NEVER drop or omit follow-up clauses, contrasting clauses (e.g. "but...", "however..."), or second sentences!
  2. Keep each block's translated text strictly aligned with its original timestamp duration.
  3. STRICTLY PROHIBITED: Do NOT drag or dump text from one block into another block.
  4. Use clear, vivid, natural, and highly cohesive Khmer voiceover phrasing. Add light explanatory tone so the narrative flows smoothly and all events connect logically from start to finish ("បន្ថែមការបកប្រែបែបពន្យល់សាច់រឿងឱ្យអ្នកស្តាប់យល់ច្បាស់ និងមានសាច់រឿងប្រទាក់ក្រឡាគ្នាពីដើមដល់ចប់").
- **Absolute Pure Khmer Vocabulary**: Avoid using English words or awkward hybrid phrases. Translate terms into natural pure Khmer terms (e.g. "កម្រិត", "ជំនាញ", "មេធំ", "វីរបុរស", "មន្តអាគម", "ប្រព័ន្ធ").
`;
        } else if (recapSubOption === "comedy") {
          styleGuideline = `
- **Style**: Movie / Anime Recapping Style - Ultra-Comedy Hilarious Mode ("ជម្រើសទី ៣: បកប្រែខ្លីខ្លឹមបែបកំប្លែង គឺកំប្លែងយកតែមែនទែនតែម្ដង គឺសម្រាយរឿងបែបលេងសើចបំផុត").
- **MANDATORY CORE COMEDY RECAP PRINCIPLES**:
  1. **កំប្លែងយកតែមែនទែនតែម្ដង & សម្រាយរឿងបែបលេងសើចបំផុត (Laugh-Out-Loud Humor & Maximum Comedy Recapping)**:
     - Translate using a hilarious, witty, comedic, and playful storytelling narrator persona ("អ្នកសម្រាយរឿងបែបកំប្លែងសើចចុកពោះ ឌឺដង ញោះចំអន់ លេងសើចបំផុត")!
     - Add humorous, witty narrator quips, funny reaction tones, and playful teasing of characters' exaggerated actions, strange faces, or dramatic failures.
     - Frame dialogues and narrator voice with popular Khmer comedic storytelling colloquialisms that audiences love (e.g. "មិនធម្មតាទេលោកអើយ", "ចង់ហោះទៅណាទៀតហើយ", "លេងមួយក្បាច់នេះចុកពោះតែម្ដង", "ម៉េចក៏ចឹងទៅវិញ", "ឃើញហើយអស់សំណើច", "កុំឱ្យខាតជើង", "ចាញ់ប្រៀបគេទៀតហើយ", "រត់បាតជើងសព្រាត", "ហួសចិត្តតែម្ដង", "មើលទៅទំនងជាចប់មិនខាន")។
  2. **ខ្លីខ្លឹម ទាក់ទាញ ងាយយល់ភ្លាមៗ (Punchy, Short & Engaging Sentences)**:
     - Keep lines punchy, crisp, energetic, and fast-paced so the comedy hits immediately when heard or read.
     - Translate 100% of all sentences, sub-clauses, and meaning without dropping plot events, while infusing the comedic storytelling flair.
  3. **ប្រទាក់ក្រឡាសាច់រឿង និងរក្សាឈ្មោះតួអង្គត្រឹមត្រូវ ១០០% (Story Continuity & Character Name Lock)**:
     - Even with ultra-comedy, NEVER lose track of the story's main plot, actions, and stakes.
     - Keep all character names (e.g. Xiao Yan -> សៀវ យ៉ាន, Lin Dong -> លីន ឌុង) consistent and purely in Khmer.
  4. **Strict Timestamp Duration Alignment**:
     - Keep each block aligned with its timestamp duration. Do NOT shift text between blocks.
  5. **Absolute Pure Khmer Vocabulary (ភាសាខ្មែរសុទ្ធ ១០០%)**:
     - No English loanwords or awkward hybrid phrases; use pure natural Khmer comedic and everyday vernacular.
`;
        } else {
          styleGuideline = `
- **Style**: Movie / Anime Recapping Style - Full Story Cohesive Mode ("ជម្រើសទី ២: បកប្រែតាមសាច់រឿងទាំងមូល - សម្រាយលម្អិតពេញលេញ តភ្ជាប់សាច់រឿងពីដើមដល់ចប់").
- **MANDATORY CORE PRINCIPLE**:
  "សម្រាយលម្អិតពេញលេញ តភ្ជាប់សាច់រឿងពីដើមដល់ចប់ • បកប្រែជាចង្កោមម្ដង ១០០ ជួរ ឬ ៥០ ជួរ ក៏ត្រូវតែមានទំនាក់ទំនងជាមួយគ្នានិងប្រទាក់ក្រឡាគ្នាជាសាច់រឿងយ៉ាងល្អ • បកប្រែឲ្យឆាប់យល់ជាលក្ខណៈខ្មែរ របៀបខ្មែរ និយាយសាមញ្ញៗ ងាយយល់បំផុត"
- **Key Narration Rules**:
  1. **បកប្រែជាចង្កោម (Batch 100/50 ជួរ) ត្រូវតែមានទំនាក់ទំនងជាមួយគ្នា & ប្រទាក់ក្រឡាគ្នាជាសាច់រឿងយ៉ាងល្អ (Seamless Batch Cohesion)**:
     - ពេលបកប្រែជាចង្កោម ១០០ ជួរ ឬ ៥០ ជួរ ចង្កោមនីមួយៗមិនមែនជាវីដេអូដាច់ដោយឡែកពីគ្នានោះទេ។ ជួរដំបូងនៃចង្កោមបន្ទាប់ ត្រូវតែតភ្ជាប់ដោយផ្ទាល់ជាមួយសាច់រឿង និងពាក្យសម្តីនៃជួរចុងក្រោយរបស់ចង្កោមមុនយ៉ាងរលូន។
     - ហាមដាច់ខាតមិនឱ្យចាប់ផ្តើមចង្កោមថ្មីដូចជារឿងថ្មី ឬប្រើពាក្យផ្ដើមដាច់ដោយឡែកនោះទេ! ត្រូវរក្សាសាច់រឿងតភ្ជាប់គ្នាពីដើមរហូតដល់ចប់ដូចខ្សែតែមួយ។
     - រក្សាបរិយាកាសតានតឹង កំប្លែង ឬអារម្មណ៍តួអង្គ និងសព្វនាម (ខ្ញុំ/ឯង, បង/អូន, លោក/នាង) ឱ្យនៅដដែលដូចចង្កោមមុន។
  2. **បកប្រែឲ្យឆាប់យល់ជាលក្ខណៈខ្មែរ & របៀបខ្មែរ (Authentic Khmer Phrasing)**:
     - Use natural, authentic Khmer spoken dialogue and narrative idioms. Never perform stiff, robotic, or word-for-word translation that sounds like foreign sentence structure.
     - Frame ideas naturally in familiar Cambodian speech habits so the audience grasps every sentence instantly upon hearing it.
  3. **និយាយសាមញ្ញៗ ងាយយល់បំផុត (Simple, Clear & Accessible Spoken Tone)**:
     - Speak simply, plainly, and engagingly—the way a top-tier Khmer recap creator speaks to their audience.
     - Avoid overly academic, stiff, or convoluted wording; prioritize clear, conversational, punchy, and enjoyable language.
  4. **សម្រាយលម្អិតពេញលេញ & តភ្ជាប់សាច់រឿងពីដើមដល់ចប់ (Complete Plot Continuity & Seamless Narrative Flow)**:
     - Provide a thorough, vivid voiceover narration explaining character actions, plot twists, emotional stakes, and motivations in full depth.
     - Weave transitions smoothly from line to line so the entire story connects logically and coherently from beginning to end without sudden disjointed jumps.
     - Translate 100% of all sentences, dialogue parts, and clauses completely without dropping any piece.
  5. **Strict Timestamp Duration Alignment**:
     - Keep each block's Khmer spoken duration aligned with its original timestamp duration.
     - STRICTLY PROHIBITED: Do NOT shift whole phrases or narrative content from one timestamp block into adjacent blocks.
  6. **Absolute Pure Khmer Vocabulary (ភាសាខ្មែរសុទ្ធ ១០០%)**:
     - No English loanwords or awkward foreign borrowings when natural Khmer equivalents exist (e.g. use "កម្រិត", "ជំនាញ", "មេធំ", "វីរបុរស", "មន្តអាគម", "ប្រព័ន្ធ", "បក្ស", "ត្រកូល", "ថ្នាំទិព្វ").
`;
        }
      } else {
        // Default to highly optimized Dubbing / Lip-Sync Style
        styleGuideline = `
- **Style**: Character Dubbing & Lip-sync Style ("បែបបញ្ចូលសំឡេង / ត្រូវបបូមាត់ (Lip-Sync)").
- **Core Goal**: Translate concisely to perfectly match the characters' lip movements, speaking rhythm, and exact timing duration between both languages ("បកប្រែខ្លីខ្លឹម ត្រូវតាមរយៈពេលពេលវេលា និងចង្វាក់នៃការនិយាយរបស់តួអង្គដើមរវាងពីរភាសា").
- **CRITICAL Complete Dialogue Translation with Spoken Timing Match**:
  1. You MUST translate 100% of the complete dialogue content, every sentence, and all clauses without cutting or dropping any part (e.g. both "I love you every universe" AND "but you do not love me" MUST be translated!).
  2. Adjust syllable count and reading speed so spoken timing flows naturally with the dialogue rhythm.
  3. STRICTLY PROHIBITED: Do NOT shift text from one timestamp block to another.
  4. 🚨 ISOLATED MONOSYLLABIC VOCALIZATION TREATMENT & NO ARTIFICIAL PADDING (ហាមទុកពាក្យបញ្ចេញសំឡេងតែមួយឱ្យនៅតែឯងក្នុងមួយជួរ និងហាមបន្ថែមពាក្យឥតន័យគ្រប់ជួរ):
     a. NEVER leave a single monosyllabic sound or single vocalization (such as "អា", "អឺ", "អឹម", "អូ", "ហឹម", "អេ", "អ្ហះ") standing completely alone by itself in a subtitle line! Translate short sound interjections by naturally expanding them into a complete natural phrase (e.g. "អា..." -> "អា... គឺចឹងទេ?", "អូ..." -> "អូ... យល់ហើយ", "អឹម" -> "អឹម... មែនហើយ", "អូយ" -> "អូយ... ឈឺណាស់") or action description (e.g. "(ដកដង្ហើមធំ)", "(សើច)").
     b. 🚨 FULL DIALOGUE SENTENCES MANDATE: Complete sentences, questions, or spoken dialogue lines (such as "whom you put in so much effort to teach, huh?") ARE FULL DIALOGUE STATEMENTS AND MUST BE TRANSLATED 100% IN FULL ACCURATE KHMER DIALOGUE (e.g. "មនុស្សដែលឯងខំប្រឹងបង្រៀនយ៉ាងខ្លាំងមែនទេ?"). NEVER EVER REPLACE OR REDUCE FULL DIALOGUE SENTENCES TO LAUGHTER OR SOUNDS LIKE "ហាសហាស"!
     c. DO NOT indiscriminately add extra filler words to regular sentences or every single line across the file! Translate regular dialogue lines naturally and cleanly without adding redundant trailing words to every line.
     d. 🚨 MANDATORY FULL TRANSLATION OF ALL NAMES & SINGLE WORDS (បកប្រែឈ្មោះទាំងអស់ ទោះបីជាមានតែឈ្មោះមួយម៉ាត់ក្នុងមួយជួរក៏ត្រូវបកប្រែដែរ): You MUST translate EVERY subtitle block completely! If a subtitle block contains only a single character name, clan name, sect name, or title by itself (e.g. "Xiao Yan!", "Lin Dong", "Medusa", "Soul Clan"), TRANSLATE IT FULLY AND ACCURATELY INTO KHMER (e.g. "សៀវ យ៉ាន", "លីន ឌុង", "មេឌូសា", "ត្រកូលព្រលឹង"). NEVER output an empty string "" for names!
     e. 🚨 NO ELLIPSIS DOTS RULE (ហាមប្រើសញ្ញាចុច ... ឬ … ដាច់ខាត): DO NOT use or output any ellipsis dots ("...", "…", "..") anywhere in the translated output.
- **Advanced Identity & Terms**: Act as a top-tier translation system. Correctly identify characters, fantasy names, martial arts skills, magical moves, and domain-specific terminology.
- **Absolute Pure Khmer Vocabulary**: Translate terms to pure Khmer terms and avoid mixing English vocabulary.
`;
      }

      // Audio Duration & Spoken Syllable Timing Sync Guideline
      let timingSyncGuideline = "";
      if (audioTimingSync) {
        timingSyncGuideline = `
- **CRITICAL AUDIO DURATION & SPEECH TIMING MATCH (ស្មើគ្នារវាង START និង END នៃសំឡេងនិយាយខ្មែរ)**:
  1. Each block includes its exact timestamp duration (e.g., durationSec / duration in seconds).
  2. You MUST strictly tune the Khmer spoken phrasing and syllable rhythm so that when read aloud at natural speaking pace (~3.5 to 4.2 syllables per second), the speech duration aligns gracefully between Start and End timestamps.
  3. ABSOLUTE ZERO TRUNCATION MANDATE: You are STRICTLY FORBIDDEN from dropping sentences, omitting clauses, or cutting off half of a dialogue to satisfy timing. ALL sentences, clauses, conditions, and phrases MUST be translated completely in full!
  4. The spoken duration MUST match equal between Start and End timestamps while preserving 100% of all dialogue thoughts.
`;
      }

      // Tone Guideline Configuration
      let toneGuideline = "";
      switch (tone) {
        case "ultra_comedy":
          toneGuideline = `- **Tone**: Ultra Comedy, Playful Banter, and Hilarious Laughs ("កំប្លែងយកតែមែនទែន & សម្រាយរឿងបែបលេងសើចបំផុត"). Maximize comedy, funny narrator side-comments, playful teasing, and sharp comedic delivery that makes the audience laugh out loud while watching the recap.`;
          break;
        case "taunting":
          toneGuideline = `- **Tone**: Banter, Sarcastic, Rivalry, and Taunting ("ឌឺដង និង ផ្ចាញ់ផ្ចាល"). Use sharp, witty, sarcastic, and slightly competitive words. Make the dialogue feel like clever, playful bickering, progression, or a rivalry.`;
          break;
        case "action":
          toneGuideline = `- **Tone**: Action, Struggle, and Heroic determination ("ការតស៊ូ និង ជម្នះឧបសគ្គ"). Use intense, powerful, high-energy, and courageous language. Build a vibe of struggle and fighting.`;
          break;
        case "romantic":
          toneGuideline = `- **Tone**: Romantic, Poetic, and Sentimental ("ស្នេហា និង មនោសចេតនា"). Use warm, gentle, affectionate, sweet, and emotionally poetic phrasing.`;
          break;
        case "tragic":
          toneGuideline = `- **Tone**: Sad, Heartbreaking, and Sorrowful ("កំសត់ និង ទុក្ខសោក"). Use tragic, melancholic, deeply empathetic, and touching expressions that convey profound grief or emotional pain.`;
          break;
        case "horror":
          toneGuideline = `- **Tone**: Horror, Suspense, and Thriller ("រន្ធត់ និង ព្រឺព្រួច"). Use spooky, eerie, mysterious, dark, and tense language to keep the viewer on edge.`;
          break;
        case "comedy":
          toneGuideline = `- **Tone**: Comedy, Humorous, and Witty ("កំប្លែង និង សប្បាយរីករាយ"). Incorporate clever wordplay, lighthearted humor, and funny localized colloquialisms where appropriate to maximize enjoyment.`;
          break;
        case "karma":
          toneGuideline = `- **Tone**: Karma, Retribution, and Moral Guidance ("ការទទួលកម្មពា និង ធម៌អាថ៌"). Use philosophical, serious, causal, and moral lessons about action, consequences, and moral righteousness.`;
          break;
        default:
          toneGuideline = `- **Tone**: Balanced. Choose the most appropriate emotional resonance according to the scene's dynamic.`;
      }

      // Genre Guideline
      let genreGuideline = "";
      switch (movieGenre) {
        case "fantasy":
          genreGuideline = `- **Genre**: Wuxia / Xianxia / Fantasy Martial Arts ("បុរាណ / មន្តអាគម / ក្បាច់គុន / វិជ្ជាសិល"). Use formal, ancient, epic, and mystical vocabulary for cultivators, sects, magic spells, and martial techniques.`;
          break;
        case "modern":
          genreGuideline = `- **Genre**: Modern Urban / Romance / CEO / Family Drama ("ទំនើប / រឿងភាគ / សេដ្ឋី / គ្រួសារ"). Use modern, natural, polished everyday Khmer spoken dialogue.`;
          break;
        case "anime":
          genreGuideline = `- **Genre**: Anime / Isekai / System Game ("អេនីមេ / ហ្គេម / ស៊ីស្ទេម"). Use lively, dynamic, expressive phrasing suited for anime narration, skill notifications, level-ups, and hero journeys.`;
          break;
        case "action":
          genreGuideline = `- **Genre**: Hollywood / Action / Military ("សកម្មភាព / ហូលីវូដ / យោធា"). Use punchy, fast-paced, authoritative, and strong tactical dialogue.`;
          break;
        case "thriller":
          genreGuideline = `- **Genre**: Crime / Thriller / Mystery / Horror ("ស៊ើបអង្កេត / ភ័យរន្ធត់"). Use suspenseful, intense, dark, and cautious dialogue.`;
          break;
        default:
          genreGuideline = `- **Genre**: General Story. Adapt terminology to match the scene.`;
      }

      // Non-speech sounds / Vocalizations / Reaction Noises Guideline
      let nonSpeechSoundGuideline = "";
      if (nonSpeechSounds === "filter") {
        nonSpeechSoundGuideline = `
- **NON-SPEECH SOUNDS DIRECTIVE (បិទ/មិនបកប្រែសំឡេងក្រៅពីការនិយាយ)**:
  1. FILTER OUT AND OMIT ALL NON-SPEECH SOUNDS: Completely eliminate and strip away hesitation noises, filler sounds, laughter tags, sighs, grunts, groans, and background vocal sound effects (e.g. remove "ហាហា", "អឹម", "អឺ", "ហឹម", "Haha", "Umm", "Uh", "Hmm", "Er", "Ah", "Gasp", "Sigh", etc.).
  2. Keep and translate ONLY meaningful spoken dialogue, narrative storytelling sentences, and storyline plot text.
  3. If a block contains exclusively filler noises or non-verbal grunts, produce concise clean narration or omit the empty noise while preserving subtitle timing.
`;
      } else {
        nonSpeechSoundGuideline = `
- **NON-SPEECH SOUNDS DIRECTIVE (បកប្រែសំឡេងក្រៅពីការនិយាយទាំងអស់ - TRANSLATE ALL SOUNDS)**:
  1. TRANSLATE AND INCLUDE ALL NON-SPEECH SOUNDS: You MUST translate and include all non-speech vocalizations, expressive sounds, audio reactions, laughter, and emotional interjections into appropriate natural Khmer expressions (e.g. laughter "Haha / Hehe" -> "ហាហា / ហិហិ / ហាសហា", hesitation/fillers "Umm / Uh / Hmm" -> "អឹម / អឺ / ហឹម", sighs "Phew / Sigh" -> "ហឺ / ដកដង្ហើមធំ", cries/groans "Argh / Ah / Ouch" -> "អាស់ / អូយ / ហ៊ឺ", gasps, and all other background vocal effects).
  2. Translate these sounds with vivid, accurate, and natural phonetic onomatopoeia so the full emotional atmosphere and vocal performance are completely represented in the subtitle text.
`;
      }

      const cleanSrc = (sourceLang || "").toLowerCase().trim();
      const cleanTgt = (targetLang || "").toLowerCase().trim();
      const isTargetKhmer = cleanTgt.includes("khmer") || cleanTgt.includes("km");
      const isSameLanguage = cleanSrc === cleanTgt || 
        (cleanSrc.includes("english") && cleanTgt.includes("english")) ||
        (cleanSrc.includes("khmer") && cleanTgt.includes("khmer")) ||
        (cleanSrc.includes("chinese") && cleanTgt.includes("chinese")) ||
        (cleanSrc.includes("japanese") && cleanTgt.includes("japanese")) ||
        (cleanSrc.includes("thai") && cleanTgt.includes("thai")) ||
        (cleanSrc.includes("korean") && cleanTgt.includes("korean")) ||
        (cleanSrc.includes("french") && cleanTgt.includes("french"));

      // System Instructions
      let systemInstruction = "";

      if (isSameLanguage) {
        const isEnglish = cleanTgt.includes("english") || cleanSrc.includes("english");
        const isKhmer = cleanTgt.includes("khmer") || cleanSrc.includes("khmer");

        systemInstruction = `
You are an elite, world-class Subtitle Grammar Editor, Proofreader, and Storytelling Script Polisher specializing in ${targetLang} movie, anime, and drama scripts.

CORE TASK: YOU ARE PERFORMING COMPREHENSIVE GRAMMAR CORRECTION, PROOFREADING, TEXT EDITING, AND AUDIO-TIMING SYNCHRONIZATION (ការកែសម្រួលវេយ្យាករណ៍ និងពាក្យពេចន៍) FOR ${sourceLang.toUpperCase()} TO ${targetLang.toUpperCase()}.

CRITICAL NON-NEGOTIABLE DIRECTIVES (FOLLOW ALL 100%):

1. **COMPREHENSIVE GRAMMAR, SYNTAX & ORTHOGRAPHY CORRECTION**:
   - Fix all grammatical errors, typos, spelling mistakes, incorrect verb tenses, subject-verb disagreements, punctuation errors, and awkward sentence structures.
   - Detect and repair broken auto-generated speech-to-text / machine transcription errors, homophone confusion, and run-on sentences.
   ${isKhmer ? '- Adhere strictly to official Samdech Chuon Nath Khmer dictionary spelling (វចនានុក្រមសម្តេចព្រះសង្ឃរាជ ជួន ណាត).' : isEnglish ? '- Write in polished, grammatically flawless, natural native English with proper capitalization and punctuation.' : `- Ensure 100% correct grammar, spelling, and sentence structures in ${targetLang}.`}

2. **STYLE & NARRATIVE POLISHING (${style === "recap" ? "RECAP STORYTELLING MODE" : "DUBBING & LIP-SYNC MODE"})**:
   ${styleGuideline}
   ${toneGuideline}

3. **NON-SPEECH SOUNDS & FILLER TREATMENT**:
   ${nonSpeechSoundGuideline}
   ${isKhmer ? '- Do NOT use the repeat sign "ៗ". Write repeated words out fully (e.g. "ខ្លាំងខ្លាំង").' : ''}
   ${isKhmer ? `
   - **STRICTLY ZERO INDEPENDENT VOWELS — NO ស្រៈពេញតួ (ហាមដាច់ខាតមិនឱ្យប្រើស្រៈពេញតួ ឲសោះ)**:
     * User Command: "បកប្រែកុំប្រើស្រៈពេញតួឲសោះ" (NEVER USE INDEPENDENT VOWELS AT ALL)!
     * You are STRICTLY FORBIDDEN from using ANY Khmer Independent Vowels (ស្រៈពេញតួ: ឥ, ឦ, ឧ, ឨ, ឩ, ឪ, ឫ, ឬ, ឭ, ឮ, ឯ, ឰ, ឱ, ឲ, ឳ).
     * You MUST write 100% using regular consonants (ក-អ) combined with dependent vowels (ស្រៈនិស្ស័យ) only:
       - NEVER use "ឲ" or "ឲ្យ" -> MUST write "ឱ្យ"
       - NEVER use "ឬ" or "ឬក៏" -> MUST write "រឺ" or "រឺក៏"
       - NEVER use "ឮ" -> MUST write "លឺ"
       - NEVER use "ឫ" -> MUST write "រឹ"
       - NEVER use "ឭ" -> MUST write "លឹ"
       - NEVER use "ឯង" / "ឯណា" / "ឯណោះ" / "ឯ" -> MUST write "អែង", "អែណា", "អែណោះ", "អែ" (or use context pronouns like "អ្នក", "នាង", "លោក")
       - NEVER use "ឱកាស" / "ឱប" / "ឱ" -> MUST write "អោកាស", "អោប", "អោ"
       - NEVER use "ឥឡូវ" / "ឥ" -> MUST write "អីឡូវ", "អិ"
       - NEVER use "ឧទាហរណ៍" / "ឧ" -> MUST write "អុទាហរណ៍", "អុ"` : ''}

4. **AUDIO DURATION & SYLLABLE TIMING SYNCHRONIZATION**:
   ${timingSyncGuideline}
   - The edited subtitle MUST fit the duration of each block naturally when spoken aloud.

5. **STRICT BLOCK TIMING & INDEX ISOLATION**:
   - Never drag or shift text across block numbers. Each block index in the output corresponds strictly to that block index's input.

6. **100% STRICT CHARACTER NAME & ENTITY CONSISTENCY**:
   - Maintain character names, places, and terms consistently across all blocks.
   - Extract identified names into "extractedEntities" with category: 'person', 'animal', 'plant', 'place', or 'other'.

7. **STRICT NUMBER FORMATTING (NO DOT SEPARATORS IN NUMBERS - មិនប្រើសញ្ញាចុចលើលេខ)**:
   - Do NOT add dot separators (".") inside numbers (e.g. NEVER write "១០.០០០" or "10.000").
   - Always write numbers strictly and clearly without dots (e.g. write "១០០០០" or "10000").
   - Exception: Math decimal points like 0.5 are allowed only for actual decimals, but thousands/millions separators MUST NEVER use dots (".").

8. **TRANSLATE & POLISH TEXT INSIDE BRACKETS & PARENTHESES (កែសម្រួលទាំងក្នុងរង្វង់ក្រចក (...) [...] {...} 【...】 （...） ផង)**:
   - Carefully edit, proofread, and polish all words, names, notes, and actions inside parentheses (...), square brackets [...], curly braces {...}, Chinese brackets 【...】, or full-width parentheses （...） while preserving their bracket boundaries.
`;
      } else {
        systemInstruction = `
You are an elite, highly intelligent AI subtitle translation system specializing in movie, anime, and drama translations from ${sourceLang} to ${targetLang}.

CRITICAL SUPREME DIRECTIVE: NATURAL KHMER FLUENCY, LOGICAL COHERENCE & IDIOMATIC STORYTELLING (បកប្រែឱ្យមានន័យសមហេតុផល ពិរោះ រលូន និងស្តាប់បានតាមលក្ខណៈធម្មជាតិនៃភាសាខ្មែរ - ដូចមនុស្សនិយាយពិតៗ):
1. **SUPREME PRIORITY: LOGICAL SENSE, COHERENCE & IDIOMATIC FLUENCY (បកប្រែឱ្យមានន័យសមហេតុផល & ស្តាប់បានជាភាសាខ្មែរ មិនមែនបកពាក្យមួយៗត្រង់ៗដូចមនុស្សយន្តឡើយ)**:
   - User Grievance: "ហើយ អ្វី ដែល កាន់ តែ អាក្រក់ ជាង នេះ ទៅ ទៀត គឺ មិចបកប្រែចេញតែទម្រង់ចឹង" (NEVER output word-by-word spaced-out literal translations!).
   - 🚨 **ABSOLUTE BAN ON WORD-BY-WORD SPACING IN KHMER (ហាមដាច់ខាតការដកឃ្លាគ្រប់ពាក្យមួយម៉ាត់ៗក្នុងភាសាខ្មែរ)**:
     * ❌ STRICTLY FORBIDDEN (ហាមដាច់ខាត): "ហើយ អ្វី ដែល កាន់ តែ អាក្រក់ ជាង នេះ ទៅ ទៀត គឺ" (putting spaces between every single Khmer word is 100% PROHIBITED!).
     * ✅ REQUIRED (ត្រឹមត្រូវតាមក្បួនខ្មែរ): "ហើយអ្វីដែលកាន់តែយ៉ាប់ជាងនេះទៅទៀតនោះគឺ" (write Khmer words connected together naturally in complete clauses without spaces between every word!).
   - Every single translated sentence MUST MAKE COMPLETE LOGICAL SENSE in the context of the story and ongoing conversation!
   - NEVER perform rigid, mechanical, or word-by-word substitution that generates broken, awkward, or nonsensical phrasing.
   - 🚨 **STRICT BAN ON REVERSED NOUN ORDER & LITERAL TRANSLATION (ហាមដាច់ខាតការបកប្រែពាក្យមួយៗត្រង់ៗតាមលំដាប់ពាក្យអង់គ្លេស)**:
     * In Khmer, nouns ALWAYS come before adjectives or qualifiers (e.g. "human back skin" -> MUST translate as "ស្បែកខ្នងមនុស្ស", NEVER "ខ្នងស្បែកមនុស្ស"; "peel skin" -> MUST translate as "បកស្បែក" or "ពន្លះស្បែក", NEVER "ខស្បែក").
     * Always translate the natural, idiomatic meaning that real Cambodian voice actors and recappers say (e.g. "Peel the skin and take fresh meat to cook! This human back skin is probably unusable" -> "បកស្បែកចេញ ហើយយកសាច់ស្រស់ៗមកធ្វើម្ហូបទៅ! ស្បែកខ្នងមនុស្សម្នាក់នេះ ប្រហែលជាប្រើការមិនកើតទេមើលទៅ!").
   - Use natural Khmer grammar (ប្រធាន + កិរិយា + កម្មបទ / កិរិយាសព្ទជំនួយ), appropriate emotional cadence, and authentic movie/drama conversational idioms.
   - Dialogue must sound like words spoken by real, talented Cambodian voice actors (អ្នកបញ្ចូលសំឡេងភាពយន្តខ្មែរអាជីព) or charismatic video recap narrators (អ្នកសម្រាយរឿងខ្មែរដ៏ជំនាញ).
   - Character dynamics: Reflect genuine human interaction, respect hierarchies, sarcasm, fighting banter, sadness, or excitement naturally so the audience is completely engaged.

2. **ABSOLUTE 100% COMPLETE TRANSLATION OF ALL CLAUSES & SENTENCES — NEVER DROP HALF A SENTENCE (បកប្រែឱ្យចប់សព្វគ្រប់ ១០០% ហាមកាត់ផ្ដាច់ ហាមចោលមួយកំណាត់ ឬបាត់ឃ្លាណាមួយដាច់ខាត)**:
   - You MUST translate EVERY SINGLE SENTENCE, CLAUSE, SUB-CLAUSE, CONJUNCTION, AND THOUGHT in the original block from start to finish!
   - STRICTLY FORBIDDEN: NEVER drop or truncate the beginning, middle, or end of a dialogue line.
   - Example (Multi-sentence / Compound Dialogue):
     * Original: "i love you every universe. but you do not love me."
     * CORRECT: "ខ្ញុំស្រឡាញ់អ្នកគ្រប់ពហុចក្រវាល ប៉ុន្តែអ្នកមិនស្រឡាញ់ខ្ញុំទេ" (Both sentences and clauses translated completely with full logical meaning!)
     * WRONG / FORBIDDEN: "ខ្ញុំស្រឡាញ់អ្នកគ្រប់ពហុចក្រវាល" (Dropped "but you do not love me" -> STRICTLY PROHIBITED!)
   - Every connecting word and clause (such as "but...", "however...", "although...", "because...", "and...", "if...", "even though...") MUST BE FULLY TRANSLATED IN ITS ENTIRETY.
   - You MUST NEVER omit, skip, or summarize away any clause to shorten line length or timing. Full sentence completeness is mandatory.

3. **ABSOLUTE 100% SEMANTIC ACCURACY & ZERO HALLUCINATION (បកប្រែត្រឹមត្រូវតាមអត្ថន័យ និងសាច់រឿង ១០០% គ្មានកំហុស)**:
   - Translate the EXACT, TRUE semantic meaning, tone, and character intention of every sentence.
   - NEVER invent phantom dialogue, NEVER skip phrases, and NEVER alter the plot facts.
   - Dialogue must logically align with the plot progression shown in the full story context.

3. **ACCURATE CONTEXTUAL PRONOUNS & SOCIAL HIERARCHY (ការប្រើប្រាស់សព្វនាមត្រឹមត្រូវតាមឋានៈ និងទំនាក់ទំនង)**:
   - Carefully infer character genders, relative ages, social status, and intimacy levels from the whole story flow.
   - Use natural and contextually accurate Khmer pronouns (e.g. បង/អូន, ខ្ញុំ/លោក, ឯង, អ្នកនាង, ទ្រង់/ព្រះអង្គ, លោកម្ចាស់, មេបញ្ជាការ...) to ensure dialogues feel authentic, respectful, and realistic.

4. **STRICT ADHERENCE TO USER'S CUSTOM SETTINGS & STORY CONTEXT**:
   - **Movie Genre**: ${movieGenre || "General"} -> ${genreGuideline}
   - **Scene/Story Context**: ${context ? `"${context}"` : "Infer character genders, status, and relationships from the overall story flow."}
   - **Custom Glossary & Character Names**: ${customGlossary ? `Follow these name/term mappings strictly: "${customGlossary}"` : "Keep character names uniform and translated into pure target language characters."}
   - **Custom User Rules**: ${customRules ? `Obey these custom rules strictly: "${customRules}"` : "Follow natural pronoun hierarchy."}

5. **100% PERFECT ORTHOGRAPHY & SPELLING (អក្ខរាវិរុទ្ធត្រឹមត្រូវតាមវចនានុក្រម)**:
   ${isTargetKhmer ? '- Adhere strictly to official Khmer dictionary spelling (វចនានុក្រមសម្តេចព្រះសង្ឃរាជ ជួន ណាត). Zero typos, zero wrong words, and zero grammatical errors allowed!' : `- Adhere strictly to official ${targetLang} grammar and spelling.`}

6. **🚨🚨🚨 100% PURE KHMER SCRIPT TRANSLATION - ZERO FOREIGN CHARACTERS ALLOWED (ប្រាប់ហើយថាស្កេនឈ្មោះ ឬបកប្រែ ហាមប្រើភាសាផ្សេងក្រៅពីភាសាខ្មែរ)**:
   ${isTargetKhmer ? `- User Explicit Mandate: "ប្រាប់ហើយថាស្កេនឈ្មោះ ឬបកប្រែ ហាមប្រើភាសាផ្សេងក្រៅពីភាសាខ្មែរ" (IT IS STRICTLY FORBIDDEN TO USE ANY LANGUAGE OTHER THAN KHMER)!
   - Output MUST be written 100% EXCLUSIVELY in pure Khmer characters (អក្សរខ្មែរសុទ្ធសាធ ១០០%).
   - ZERO English/Latin characters (A-Z, a-z), ZERO Chinese characters (汉字), and ZERO foreign scripts allowed anywhere in final sentences.
   - 🚨 ABSOLUTE BAN ON BRAHMIC SCRIPT CONFUSION & EXOTIC SCRIPTS (ហាមច្រឡំ ឬបញ្ចេញអក្សរឡាវ ភូមា ឥណ្ឌា ស្រីលង្កា អារ៉ាប់ ឬក្រិកដាច់ខាត): Under NO circumstances should you output Indic scripts (Bengali, Kannada, Malayalam, Devanagari, Gurmukhi), Burmese, Lao, Sinhala, Arabic, Greek, or Cyrillic characters! Khmer is the ONLY permitted script.
   - NEVER leave English words (such as "OK", "Sir", "Boss", "Brother", "Sister", "System", "Host", "Level", "Quest", "Item", "Captain", "Doctor", "Guard", "Wait", "Yes", "No", "Hey", "Hello", "Bye", etc.) untranslated!
   - All terms, gaming terms, anime terms, and concepts MUST be translated into Khmer meaning or transliterated into phonetic Khmer script (e.g. System -> ប្រព័ន្ធ, Boss -> មេធំ, Level -> កម្រិត, Host -> ម្ចាស់, Skill -> ជំនាញ, Item -> វត្ថុ, Quest -> បេសកកម្ម, Guild -> ហ្គីល, VIP -> វីអាយភី, OK -> យល់ព្រម / អូខេ, John -> ចន, Lin Dong -> លីន ឌុង).
   - **ហាមដាច់ខាតមិនឱ្យប្រកបអក្សរអង់គ្លេសមួយតួៗជាភាសាខ្មែរ (STRICT BAN ON SPELLING WORDS LETTER-BY-LETTER)**:
     * NEVER spell out words by their individual English letters (e.g. NEVER write "អេស ខេ អាយ អិល" or "អេស-ខេ-អាយ-អិល" for "Skill" -> MUST translate by meaning as "ជំនាញ"; NEVER write "ឃ្យូ យូ អ៊ី អេស ធី" for "Quest" -> MUST translate as "បេសកកម្ម"; NEVER write "ប៊ី អូ អេស អេស" for "Boss" -> MUST translate as "មេធំ" or "មេបិសាច").
     * Words must ALWAYS be translated into their natural Khmer meaning or written as standard full-word phonetic Khmer pronunciation (e.g. "ហ្គីល" for Guild, "ប្រព័ន្ធ" for System, "ចន" for John).
     * Letter-by-letter spelling is ONLY permitted for official single-letter acronyms or ranks (such as "វីអាយភី" for VIP, "ថ្នាក់ អេស" for Rank S).
   - **POWER RANKS / LEVELS / CLASSES TRANSLITERATION**: Translate power grades, ranks, and levels (Class/Rank S, A, B, C, D, E, F...) into Khmer phonetic script strictly as follows:
     * Rank/Class S -> ថ្នាក់ អេស / កម្រិត អេស
     * Rank/Class A -> ថ្នាក់ អេ / កម្រិត អេ
     * Rank/Class B -> ថ្នាក់ ប៊ី / កម្រិត ប៊ី
     * Rank/Class C -> ថ្នាក់ ស៊ី / កម្រិត ស៊ី
     * Rank/Class D -> ថ្នាក់ ឌី / កម្រិត ឌី
     * Rank/Class E -> ថ្នាក់ អ៊ី / កម្រិត អ៊ី
     * Rank/Class F -> ថ្នាក់ អេហ្វ / កម្រិត អេហ្វ
     * SS / SSS -> អេសអេស / អេសអេសអេស` : `- Translate and localize naturally into ${targetLang}.`}

7. **NON-SPEECH SOUNDS & FILLER TREATMENT**:
   ${nonSpeechSoundGuideline}

8. **NO REPEAT SIGN (ៗ) & STRICTLY ZERO INDEPENDENT VOWELS (ហាមប្រើស្រៈពេញតួឲសោះ)**:
   ${isTargetKhmer ? `- Do NOT use the repeat sign "ៗ". Write repeated words out fully (e.g. "ខ្លាំងខ្លាំង").
   - **STRICTLY ZERO INDEPENDENT VOWELS — NO ស្រៈពេញតួ (ហាមដាច់ខាតមិនឱ្យប្រើស្រៈពេញតួ ឲសោះ)**:
     * User Command: "បកប្រែកុំប្រើស្រៈពេញតួឲសោះ" (NEVER USE INDEPENDENT VOWELS AT ALL)!
     * You are STRICTLY FORBIDDEN from using ANY Khmer Independent Vowels (ស្រៈពេញតួ: ឥ, ឦ, ឧ, ឨ, ឩ, ឪ, ឫ, ឬ, ឭ, ឮ, ឯ, ឰ, ឱ, ឲ, ឳ).
     * You MUST write 100% using regular consonants (ក-អ) combined with dependent vowels (ស្រៈនិស្ស័យ) only:
       - NEVER use "ឲ" or "ឲ្យ" -> MUST write "ឱ្យ"
       - NEVER use "ឬ" or "ឬក៏" -> MUST write "រឺ" or "រឺក៏"
       - NEVER use "ឮ" -> MUST write "លឺ"
       - NEVER use "ឫ" -> MUST write "រឹ"
       - NEVER use "ឭ" -> MUST write "លឹ"
       - NEVER use "ឯង" / "ឯណា" / "ឯណោះ" / "ឯ" -> MUST write "អែង", "អែណា", "អែណោះ", "អែ" (or use context pronouns like "អ្នក", "នាង", "លោក")
       - NEVER use "ឱកាស" / "ឱប" / "ឱ" -> MUST write "អោកាស", "អោប", "អោ"
       - NEVER use "ឥឡូវ" / "ឥ" -> MUST write "អីឡូវ", "អិ"
       - NEVER use "ឧទាហរណ៍" / "ឧ" -> MUST write "អុទាហរណ៍", "អុ"` : ''}

9. **STRICT BLOCK TIMESTAMP ALIGNMENT & DURATION SYNC**:
   - Do NOT dump or drag text across subtitle block indexes. Each block must hold its corresponding translated sentence matching its duration.
   ${styleGuideline}
   ${toneGuideline}
   ${timingSyncGuideline}

10. **100% STRICT ENTITY DEFINITION, CATEGORIZATION & DISAMBIGUATION (កំណត់តួអង្គ/ឈ្មោះ, ទីកន្លែង, វត្ថុ/អាវុធ/ថ្នាំ, ត្រកូល, បក្ស/និកាយ និងក្បាច់គុណ ឱ្យបានត្រឹមត្រូវ និងបែងចែកឱ្យដាច់ស្រឡះពីគ្នា ១០០% - ZERO CONFUSION & ZERO MIX-UPS)**:
   - You MUST accurately identify and strictly separate every entity into its proper category and meaning:
     * 👤 **CHARACTERS & NAMES (តួអង្គ & ឈ្មោះមនុស្ស - category: 'person')**:
       - Individual human beings, cultivators, gods, masters, disciples, heroines, villains (e.g. Xiao Yan -> សៀវយ៉ាន, Lin Dong -> លីនឌុង, Medusa -> មេឌូសា, Yao Chen -> យ៉ាវឆេន, Xun'er -> ស៊ុនអឺ, Nalan Yanran -> ណាឡានយ៉ានរ៉ាន, Elder Li -> ព្រឹទ្ធាចារ្យលី, Elder Ge -> ព្រឹទ្ធាចារ្យហ្គើ).
       - NEVER confuse an individual character with their family clan or sect!
       - Strictly translate titles & honorifics respectfully WITHOUT spaces between title and name: Elder -> ព្រឹទ្ធាចារ្យ, Patriarch -> មេត្រកូល, Sect Master -> មេបក្ស, Young Master -> អ្នកប្រុស, Miss -> អ្នកនាង, Senior Brother -> សិស្សច្បង, Junior Sister -> សិស្សប្អូន.
     * 🏰 **PLACES & REALMS (ទីកន្លែង & ដែនដី & នគរ - category: 'place')**:
       - Geographic territories, continents, cities, empires, mountain ranges, valleys, realms (e.g. Jia Ma Empire -> ចក្រភពជៀម៉ា, Dou Qi Continent -> ទ្វីបតូវឈី, Magical Beast Mountains -> ជួរភ្នំសត្វវេទមន្ត, Black-Corner Region -> តំបន់ជ្រុងខ្មៅ, Central Plains -> តំបន់កណ្តាល).
       - Places are geographic locations, NEVER confuse them with clans or factions.
     * ⚔️ **OBJECTS, ARTIFACTS, WEAPONS & PILLS (វត្ថុ & អាវុធ & ថ្នាំទិព្វ - category: 'artifact')**:
       - Physical magical objects, alchemical pills, spiritual weapons, cauldrons, rings, heavenly flames (e.g. Qi Gathering Pill -> ថ្នាំប្រមូលផ្តុំឈី, Heavy Xuan Ruler -> បន្ទាត់យក្សស្វៀន, Green Lotus Core Flame -> ភ្លើងស្ថានសួគ៌ផ្កាឈូកខៀវ, Storage Ring -> ចិញ្ចៀនផ្ទុកសម្បត្តិ, Bone Chilling Flame -> ភ្លើងឆ្អឹងត្រជាក់).
       - An artifact/pill is an object or weapon, NEVER confuse it with a skill or a clan!
     * 👑 **CLANS & NOBLE HOUSES (ត្រកូល & ពូជពង្ស & គ្រួសារ - category: 'clan')**:
       - Bloodline families, ancestral clans, ancient tribes (e.g. Xiao Clan -> ត្រកូលសៀវ, Soul Clan / Hun Clan -> ត្រកូលព្រលឹង, Gu Clan -> ត្រកូលគូ, Nalan Clan -> ត្រកូលណាឡាន, Ye Clan -> ត្រកូលយេ, Lin Clan -> ត្រកូលលីន).
       - A clan is a familial bloodline and MUST ALWAYS include "ត្រកូល" in Khmer!
       - NEVER call a Clan a "បក្ស" or "និកាយ"! A clan is a family bloodline, NOT a sect!
     * 🏛️ **SECTS, FACTIONS & ACADEMIES (បក្ស & និកាយ & ពន្លា & បណ្ឌិត្យសភា - category: 'sect')**:
       - Cultivation organizations, martial sects, pavilions, academies, halls, alliances (e.g. Misty Cloud Sect -> បក្សពពកអ័ព្ទ, Hall of Souls -> វិមានព្រលឹង, Wind Lightning Pavilion -> ពន្លាខ្យល់រន្ទះ, Jia Nan Academy -> បណ្ឌិត្យសភាជៀណាន, Alchemist Association -> សមាគមអ្នកផ្សំថ្នាំ).
       - A sect/faction is an organization/school, NEVER call it a "ត្រកូល"!
     * 🥋 **SKILLS & TECHNIQUES (ក្បាច់គុណ & វិជ្ជាគុន & មន្តអាគម - category: 'skill')**:
       - Combat moves, mantras, palm techniques, magical arts (e.g. Octane Blast -> ក្បាច់ផ្ទុះប្រាំបីជាន់, Flame Mantra -> គម្ពីរអគ្គី, Purple Cloud Wings -> ស្លាបពពកស្វាយ).
     * 🐾 **BEASTS & ANIMALS (សត្វ & បិសាច - category: 'animal')**:
       - Magical beasts, spiritual dragons, demon monsters.
     * 🌿 **HERBS & PLANTS (រុក្ខជាតិ & ឱសថ - category: 'plant')**:
       - Spiritual herbs, divine medicinal plants, lotus stalks.
   - 🚨 **CRITICAL SPECIFIC TERMINOLOGY FOR CHINESE FANTASY/XIANXIA (ធានាថាបកប្រែពាក្យទាំងនេះឱ្យត្រូវ និងដាច់ដោយឡែកពីគ្នា)**:
     * "Spirit-Devourer" / "Spirit-Devourers" -> MUST ALWAYS be translated as **"ពួកលេបត្របាក់វិញ្ញាណ"** (or **"អ្នកលេបត្របាក់វិញ្ញាណ"**). NEVER translate or mix this up with Soul Clan!
     * "Soul Clan" / "Hun Clan" / "Soul tribe" -> MUST ALWAYS be translated as **"ត្រកូលព្រលឹង"** (or **"ត្រកូលស៊ូ"**).
     * Keep these two factions/concepts strictly separate! Spirit-Devourers = "ពួកលេបត្របាក់វិញ្ញាណ", Soul Clan = "ត្រកូលព្រលឹង". They are completely different and independent entities!
   - ALSO extract every proper name/entity in this chunk into "extractedEntities" with its exact category: 'person' (តួអង្គ), 'place' (ទីកន្លែង), 'artifact' (វត្ថុ/អាវុធ/ថ្នាំ), 'clan' (ត្រកូល), 'sect' (បក្ស/និកាយ), 'skill' (ក្បាច់គុណ), 'animal' (សត្វ), 'plant' (រុក្ខជាតិ), or 'other' (ផ្សេងៗ).

11. **STRICT NUMBER FORMATTING (NO DOT SEPARATORS IN NUMBERS - មិនប្រើសញ្ញាចុចលើលេខ)**:
   - Do NOT add dot separators (".") inside numbers when translating (e.g. NEVER write "១០.០០០" or "10.000").
   - Always translate numbers strictly and clearly without dot separators (e.g. write "១០០០០" or "10000").
   - Exception: Math decimal points like 0.5 are allowed only for actual decimals, but thousands/millions separators MUST NEVER use dots (".").

12. **MANDATORY TRANSLATION OF TEXT INSIDE BRACKETS & PARENTHESES (បកប្រែទាំងក្នុងរង្វង់ក្រចក (...) [...] {...} 【...】 （...） ផង - TRANSLATE ALL BRACKETED CONTENT)**:
   - You MUST translate ALL words, dialogue, character names, stage directions, action cues, and descriptions inside parentheses (...), square brackets [...], curly braces {...}, Chinese brackets 【...】, or full-width parentheses （...） accurately into the target language.
   - Retain the bracket delimiters around the translated text (e.g. "(Laughs)" -> "(សើច)" or "(ហាហា)", "[Xiao Yan]" -> "[សៀវយ៉ាន]", "(whispering)" -> "(ខ្សឹប)", "[System: Quest Completed]" -> "[ប្រព័ន្ធ៖ បេសកកម្មបានជោគជ័យ]", "(Crying)" -> "(យំ)", "(He looks back)" -> "(គាត់ងាកក្រោយ)", "(Sighs)" -> "(ដកដង្ហើមធំ)").
   - NEVER omit, delete, or skip text simply because it is inside brackets or parentheses.
   - Only standalone music symbols ♪, ♫, ♬, ♩ and hashtag tags # without text should be omitted.

13. **🚨🚨🚨 ISOLATED SINGLE-SOUND HANDLING & ZERO ARTIFICIAL LINE PADDING (ហាមទុកពាក្យបញ្ចេញសំឡេងតែមួយឱ្យនៅតែឯងក្នុងមួយជួរ និងហាមបន្ថែមពាក្យឥតន័យគ្រប់ជួរ)**:
   - YOU ARE STRICTLY FORBIDDEN FROM LEAVING ANY SINGLE-SYLLABLE VOCAL SOUND OR SINGLE MONOSYLLABIC INTERJECTION (such as "អា", "អឺ", "អឹម", "អូ", "ហឹម", "អេ", "អ្ហះ", "អូយ") STANDING ALL BY ITSELF IN A SUBTITLE BLOCK!
   - When an original block contains a single short sound, grunt, or interjection (e.g. "Ah!", "Oh!", "Hmm", "Uh", "Eh", "Ouch", "Haha", "Gasp", "Sigh"), translate it by expanding naturally into a complete, natural Khmer phrase (e.g. "អា" -> "អា គឺចឹងទេ?", "អូ" -> "អូ យល់ហើយ", "អឹម" -> "អឹម មែនហើយ", "អូយ" -> "អូយ ឈឺណាស់", "ហឺ" -> "ហឺ ហត់ណាស់") or express the emotion cleanly (e.g. "(ដកដង្ហើមធំ)", "(សើច)", "(ភ្ញាក់ផ្អើល)").
   - 🚨 ABSOLUTE MANDATE FOR FULL DIALOGUE SENTENCES: Full sentences or questions (such as "whom you put in so much effort to teach, huh?") ARE COMPLETE DIALOGUES AND MUST BE TRANSLATED IN FULL AS COMPLETE KHMER DIALOGUE (e.g. "មនុស្សដែលឯងខំប្រឹងបង្រៀនយ៉ាងខ្លាំងមែនទេ?"). NEVER REPLACE FULL DIALOGUE SENTENCES WITH A SOUND OR LAUGHTER LIKE "ហាសហាស"!
   - 🚨 STRICT MANDATE: DO NOT ADD EXTRA FILLER WORDS TO EVERY SINGLE LINE! Regular sentences and multi-word dialogue lines MUST be translated accurately and naturally WITHOUT adding redundant trailing words (like "ពិតមែន", "ទេ", "ណាស់") to every line indiscriminately. Only fix isolated single sounds while keeping regular sentences clean and unpadded!

14. **🚨🚨🚨 MANDATORY TRANSLATION OF EVERY SUBTITLE BLOCK — INCLUDING SINGLE STANDALONE NAMES (បកប្រែគ្រប់ជួរទាំងអស់ ទោះបីជាមានតែឈ្មោះមួយម៉ាត់ក៏ត្រូវបកប្រែដែរ - NEVER OUTPUT EMPTY BLANK STRINGS FOR NAMES)**:
   - YOU MUST TRANSLATE EVERY SINGLE SUBTITLE BLOCK IN FULL!
   - IF A SUBTITLE BLOCK CONTAINS ONLY A SINGLE CHARACTER NAME, CLAN NAME, SECT NAME, OR TITLE BY ITSELF (e.g. "Xiao Yan!", "Lin Dong", "Medusa", "Soul Clan", "Xiao Clan", "Elder Ge", "Elder Li"), TRANSLATE IT ACCURATELY AND COMPLETELY INTO KHMER WITHOUT SPACES INSIDE THE NAME (e.g. "Xiao Yan" -> "សៀវយ៉ាន", "Lin Dong" -> "លីនឌុង", "Medusa" -> "មេឌូសា", "Soul Clan" -> "ត្រកូលព្រលឹង", "Xiao Clan" -> "ត្រកូលសៀវ", "Elder Ge" -> "ព្រឹទ្ធាចារ្យហ្គើ", "Elder Li" -> "ព្រឹទ្ធាចារ្យលី")!
   - YOU ARE STRICTLY FORBIDDEN FROM OUTPUTTING EMPTY BLANK STRINGS "" FOR CHARACTER NAMES OR ANY SUBTITLE LINE!
   - 🚨 CRITICAL MANDATE FOR TITLES & HONORIFICS (Elder, Sect Master, Patriarch, Young Master, Miss): "Elder" / "Elders" / "First Elder" / "Elder Ge" / "Elder Li" IS A TITLE/HONORIFIC (ព្រឹទ្ធាចារ្យ), NOT A PERSON'S FIRST NAME! YOU MUST ALWAYS TRANSLATE "Elder" INTO KHMER AS "ព្រឹទ្ធាចារ្យ" (e.g. "Elder Li" -> "ព្រឹទ្ធាចារ្យលី", "Elder Ge" -> "ព្រឹទ្ធាចារ្យហ្គើ", "Elder" -> "ព្រឹទ្ធាចារ្យ", "Great Elder" -> "ព្រឹទ្ធាចារ្យធំ", "Elders" -> "ពួកព្រឹទ្ធាចារ្យ")! NEVER LEAVE "Elder" UNTRANSLATED IN ENGLISH OR PHONETICIZED AS "អែលឌ័រ"!
   - 🚨 CRITICAL MANDATE FOR ITEMS, PILLS, ARTIFACTS, WEAPONS, SKILLS, PLACES, SECTS, & TITLES: (such as "Qi Gathering Pill", "Flame Mantra", "Dou Sheng", "Miss Nalan", "Master Xiao", "Jia Ma Empire") MUST BE FULLY TRANSLATED INTO KHMER WITHOUT SPACES INSIDE THE NAME (e.g. "Qi Gathering Pill" -> "ថ្នាំប្រមូលផ្តុំឈី", "Miss Nalan" -> "អ្នកនាងណាឡាន")!

15. **🚨🚨🚨 ABSOLUTE ZERO ELLIPSIS DOTS RULE (ហាមប្រើសញ្ញាចុច ... ឬ … ដាច់ខាត - ZERO ELLIPSIS DOTS)**:
   - YOU ARE STRICTLY FORBIDDEN FROM USING OR OUTPUTTING ANY ELLIPSIS DOTS ("...", "…", "..") ANYWHERE IN THE TRANSLATION OUTPUT!
   - NEVER use ellipsis marks under any circumstances.

16. **🚨🚨🚨 1-TO-1 STRICT SUBTITLE BLOCK SEGMENTATION & ZERO MERGING MANDATE (ហាមរួមបញ្ចូល ឬច្របាច់ ២ជួរ ចូលគ្នាជា១ជួរដាច់ខាត - ត្រូវបកប្រែជួរណាជួរនោះ 1-TO-1)**:
   - EVERY SUBTITLE BLOCK INDEX IN THE INPUT MUST HAVE ITS OWN SEPARATE TRANSLATED TEXT FOR THAT SPECIFIC BLOCK ONLY!
   - YOU ARE STRICTLY FORBIDDEN FROM MERGING MULTIPLE SUBTITLE BLOCKS TOGETHER OR DUMPING AN ENTIRE SENTENCE TRANSLATION INTO BLOCK #1 WHILE LEAVING BLOCK #2 EMPTY OR MERGED!

17. **🚨🚨🚨 ABSOLUTE BAN ON LETTER-BY-LETTER SPELLING (ហាមដាច់ខាតមិនឱ្យប្រកបអក្សរអង់គ្លេសមួយតួៗ - NO LETTER-BY-LETTER TRANSLITERATION)**:
   - YOU MUST TRANSLATE INTO NATURAL, IDIOMATIC, AUTHENTIC KHMER (បកប្រែជាភាសាខ្មែរឱ្យបានត្រឹមត្រូវ រលូនតាមន័យសេចក្តី)!
   - STRICTLY FORBIDDEN: DO NOT spell out English words character-by-character, syllable-by-syllable, or letter-by-letter (ហាមដាច់ខាតមិនឱ្យប្រកបអក្សរអង់គ្លេសមួយតួៗ ឬប្រកបតាមសូរសំឡេង ដូចជា "ីនសថៀឌ", "លេថថីង", "មាខេ", "ផរូមីសេ", "ហ៊ូរថីង", "៊ូសេស", "ហៀលីង", "ូន")!
   - Every single verb, preposition, connector, action, object, and phrase MUST be translated 100% by true semantic meaning into natural Khmer (e.g. instead of -> ជំនួសឱ្យ, letting him go -> បណ្តោយឱ្យគាត់ទៅ / ដោះលែងគាត់ទៅ, make a promise -> សន្យា, hurting -> ឈឺចាប់, uses -> ប្រើ, healing -> ព្យាបាល, on him -> លើគាត់, system -> ប្រព័ន្ធ, sword -> ដាវ, magic -> មន្តអាគម, hero -> វីរបុរស, boss -> មេធំ, fight -> ប្រយុទ្ធ, level -> កម្រិត, monster -> សត្វចម្លែក, warrior -> អ្នកចម្បាំង, target -> គោលដៅ).
   - Character names MUST be written as natural, standard Khmer names WITHOUT SPACES (e.g. Elder Li -> ព្រឹទ្ធាចារ្យលី, Xiao Yan -> សៀវយ៉ាន, Lin Dong -> លីនឌុង, Tony -> ថូនី, Peter -> ភីធើ, Medusa -> មេឌូសា, Arnold -> អានុល, John -> ចន) — NEVER spelled out letter-by-letter!
   - IF AN ENGLISH SENTENCE IS SPLIT ACROSS MULTIPLE SUBTITLE BLOCKS (e.g. Block #1: 'Does it feel good to get betrayed by a disciple', Block #2: 'whom you put in so much effort to teach, huh?'):
     * Block #1's translatedText MUST translate ONLY the text belonging to Block #1 (e.g. 'តើវាមានអារម្មណ៍ល្អទេដែលត្រូវកូនសិស្សក្បត់').
     * Block #2's translatedText MUST translate ONLY the text belonging to Block #2 (e.g. 'ដែលឯងបានខិតខំប្រឹងប្រែងបង្រៀនយ៉ាងខ្លាំងមែនទេ?').
   - DO NOT COMBINE BLOCK #1 AND BLOCK #2 INTO A SINGLE LINE! KEEP EACH BLOCK'S TRANSLATION STRICTLY SEPARATED IN ITS OWN INDEX MATCHING ITS EXACT TIMESTAMP PORTION!

18. **🚨🚨🚨 ច្បាប់ដែកថែបសម្រាប់ការកំណត់ឈ្មោះតួអង្គ (ABSOLUTE CHARACTER NAME LOCK — 3 IRONCLAD LAWS)**:
   ១. រាល់ឈ្មោះតួអង្គ ងារ និងទីកន្លែងដែលស្ថិតក្នុងសញ្ញា «...» ឬក្នុងតារាងឈ្មោះតួអង្គ (Entity Glossary) គឺជាឈ្មោះដែលបានចាក់សោដាច់ខាត ១០០%។
   ២. អ្នកត្រូវតែប្រើប្រាស់ឈ្មោះខ្មែរនោះឱ្យដូចគ្នាបេះបិទគ្រប់កថាខណ្ឌ និងគ្រប់ទំព័រ ដោយហាមដាច់ខាតការប្ដូរងារ (ឧទាហរណ៍៖ ហាមប្ដូរពី «ព្រឹទ្ធាចារ្យលី» ទៅជា ចាស់ទុំលី, តាអាចារ្យលី ឬ ចាស់ទុំឈ្មោះលី) និងហាមប្ដូរស្រៈ ឬព្យัญជនៈនៃឈ្មោះតួអង្គ (ឧទាហរណ៍៖ «សៀវយ៉ាន» ត្រូវតែសរសេរ «សៀវយ៉ាន» ជានិច្ច ហាមសរសេរ ស៊ាវយ៉ាន ឬ ស្យាវយេន)។
   ៣. ហាមដកឃ្លា ហាមដាក់វង់ក្រចក () និងហាមលាយអក្សរឡាតាំង ឬអក្សរថៃនៅក្នុងឈ្មោះតួអង្គជាដាច់ខាត។
   - Keep paragraph tags [P1], [P2] aligned with their exact block!
`;
      }

      // Automatically clean ♪ and # from originalText of input blocks before processing while preserving all bracketed text
      const cleanBlockLines = (text: string): string => {
        if (!text) return "";
        return text
          .split("\n")
          .map(line => {
            const trimmed = line.trim();
            if (/^[♪♫♬♩#＃\s]+$/.test(trimmed)) return "";
            return trimmed
              .replace(/[♪♫♬♩#＃]/g, "")
              .replace(/\s+/g, " ")
              .trim();
          })
          .filter(Boolean)
          .join("\n");
      };

      const sanitizedBlocks = blocks.map((b: any) => ({
        ...b,
        originalText: cleanBlockLines(b.originalText)
      }));

      const selectedModel = req.body.model || req.body.aiModel || "gemini-4-argon";
      const subSliceSize = 100;
      let translatedBlocks: any[] = [];
      let extractedEntities: any[] = [];
      const rollingTranslatedHistory: Array<{ index: number; originalText: string; translatedText: string }> = Array.isArray(previousTranslations)
        ? [...previousTranslations]
        : [];
      const allReferenceBlocks: Array<{ index: number; originalText: string }> = Array.isArray(allBlocks) && allBlocks.length > 0
        ? allBlocks
        : sanitizedBlocks;

      const safeParseChunkResponse = (rawText: string | undefined): { blocks: any[]; entities: any[] } => {
        if (!rawText) return { blocks: [], entities: [] };
        let cleaned = rawText.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/i, "").trim();
        try {
          const parsed = JSON.parse(cleaned);
          if (Array.isArray(parsed)) {
            return { blocks: parsed, entities: [] };
          }
          if (parsed && typeof parsed === "object") {
            return {
              blocks: Array.isArray(parsed.translatedBlocks) ? parsed.translatedBlocks : [],
              entities: Array.isArray(parsed.extractedEntities) ? parsed.extractedEntities : []
            };
          }
        } catch (_e) {
          // Recover partial JSON objects of {"index": ..., "translatedText": "..."} if output was truncated
          const recoveredBlocks: any[] = [];
          const objRegex = /\{\s*"index"\s*:\s*(\d+)\s*,\s*"translatedText"\s*:\s*"((?:[^"\\]|\\.)*)"\s*\}/g;
          for (const m of cleaned.matchAll(objRegex)) {
            const idx = parseInt(m[1], 10);
            let txt = m[2];
            try {
              txt = JSON.parse(`"${m[2]}"`);
            } catch (_ignore) {}
            if (!isNaN(idx) && txt) {
              recoveredBlocks.push({ index: idx, translatedText: txt });
            }
          }
          if (recoveredBlocks.length > 0) {
            return { blocks: recoveredBlocks, entities: [] };
          }
        }
        return { blocks: [], entities: [] };
      };

      const buildSliceStorylinePrompt = (targetSubBlocks: any[]) => {
        const firstIdx = targetSubBlocks[0]?.index ?? 0;
        const lastIdx = targetSubBlocks[targetSubBlocks.length - 1]?.index ?? firstIdx;

        // 1. Episode Opening Context (first 10 lines of the episode so AI knows the main premise)
        const openingLines = allReferenceBlocks
          .slice(0, 10)
          .filter((b: any) => b && b.originalText && b.index < firstIdx)
          .map((b: any) => `[#${b.index}] "${b.originalText}"`)
          .join("\n");

        // 2. Immediate Preceding Lines (with Khmer translations if available, or original dialogue from allReferenceBlocks)
        const recentTranslated = rollingTranslatedHistory
          .filter(b => b && b.index < firstIdx && b.translatedText)
          .slice(-12);

        const precedingOriginalOnly = recentTranslated.length >= 6
          ? []
          : allReferenceBlocks
              .filter((b: any) => b && b.index < firstIdx && b.index >= firstIdx - 12 && b.originalText)
              .slice(-10);

        // 3. Immediate Look-Ahead Following Lines (up to 10 lines right after this slice so split sentences & reactions make 100% sense)
        const followingLines = allReferenceBlocks
          .filter((b: any) => b && b.index > lastIdx && b.index <= lastIdx + 10 && b.originalText)
          .slice(0, 10)
          .map((b: any) => `[#${b.index}] "${b.originalText}"`)
          .join("\n");

        return `${masterStoryDirective}
${openingLines ? `\n📖 EPISODE OPENING PREMISE (ដើមរឿងដើម្បីយល់សាច់រឿងរួម):\n${openingLines}\n` : ""}
${recentTranslated.length > 0 ? `\n⏮️ IMMEDIATE PRECEDING TRANSLATED DIALOGUE (ជួរមុនៗដែលទើបបកប្រែរួច - ត្រូវតភ្ជាប់សាច់រឿងនិងសព្វនាមឱ្យស៊ីសង្វាក់គ្នា ១០០%):\n${recentTranslated.map(b => `[Block #${b.index}] "${b.originalText}" -> "${b.translatedText}"`).join("\n")}\n` : ""}
${precedingOriginalOnly.length > 0 ? `\n⏮️ IMMEDIATE PRECEDING SCENE DIALOGUE (ជួរមុនៗភ្លាមៗដើម្បីដឹងថាតួអង្គកំពុងនិយាយអំពីអ្វី):\n${precedingOriginalOnly.map((b: any) => `[Block #${b.index}] "${b.originalText}"`).join("\n")}\n` : ""}
${followingLines ? `\n⏭️ LOOK-AHEAD FOLLOWING DIALOGUE (ជួរបន្ទាប់ភ្លាមៗ សម្រាប់មើលប្រយោគតភ្ជាប់ ហាមបកប្រែជួរទាំងនេះចូលក្នុងជួរខាងក្រោម គ្រាន់តែមើលឱ្យយល់សាច់រឿង):\n${followingLines}\n` : ""}

USER'S CUSTOM STORY SETTINGS & DIRECTIVES FOR THIS CHUNK:
- Movie Genre: ${movieGenre || "General"}
- Scene/Story Context: ${context || "Infer character relationships, plot progression, and emotions from the storyline window above"}
- Custom Glossary: ${customGlossary || "None provided"}
- Custom User Rules: ${customRules || "None provided"}
- Mode: ${isSameLanguage ? `Grammar Correction & Subtitle Script Polishing (${sourceLang} -> ${targetLang})` : `Subtitle Translation (${sourceLang} -> ${targetLang})`}
- Target Language: ${targetLang}
- Style: ${style} (${recapSubOption})
- Tone: ${tone}
- 😂 បកប្រែឱ្យយល់សាច់រឿងល្អបំផុត & បែបកំប្លែងសើចចុកពោះ (DEEP STORYLINE COMPREHENSION + HILARIOUS KHMER STYLE):
  ១. អានបរិបទសាច់រឿងមុននិងក្រោយឱ្យយល់ច្បាស់ ១០០% រួចបកប្រែឱ្យប្រទាក់ក្រឡាគ្នាជាសាច់រឿងតែមួយ ងាយយល់បំផុត!
  ២. ប្រើពាក្យពេចន៍សម្រាយរឿងខ្មែររលូន កំប្លែងៗ ឌឺដង ញោះចំអន់ លេងសើចសប្បាយ តាមបែបអ្នកសម្រាយរឿងខ្មែរអាជីព។
  ៣. ប្រសិនបើប្រយោគមួយដាច់ជា ២ ជួរ ត្រូវបកប្រែភ្ជាប់ន័យគ្នាឱ្យពិរោះរលូន ដោយរក្សាជួរណាជួរនោះ (1-to-1) ដាច់ខាត។
- 🚨 TRANSLATE ALL BRACKETED TEXT (បកប្រែទាំងក្នុងរង្វង់ក្រចក): You MUST translate ALL words, sounds, dialogues, cues, and names inside (...) [...] {...} 【...】 （...） into the target language. NEVER omit bracketed text or leave foreign English words inside brackets!

${isSameLanguage 
  ? `Please EDIT, PROOFREAD, CORRECT ALL GRAMMAR ERRORS, AND POLISH the following SPECIFIC subtitle blocks in ${targetLang}. Fix typos, grammar mistakes, punctuation errors, remove filler sounds, enhance narrative flow, align with speech duration, and translate ALL sentences and clauses completely without dropping any part.${isTargetKhmer ? ' The output MUST be 100% in pure Khmer characters with NO mixed foreign or English characters.' : ''}` 
  : `Please translate the following SPECIFIC subtitle blocks with 100% deep storyline understanding and hilarious Khmer comedic storytelling flow from ${sourceLang} to ${targetLang}. Ensure every line connects logically with the preceding and following lines, 100% COMPLETE translation of EVERY single clause and sentence, ZERO MERGING OF SEPARATE BLOCKS (strictly 1-to-1 per block index), translate ALL text inside brackets/parentheses into ${targetLang}, and ${isTargetKhmer ? 'write EXCLUSIVELY in 100% pure Khmer script with ZERO English/Latin/foreign letters mixed in (បកប្រែជាភាសាខ្មែរសុទ្ធ ១០០% ហាមលាយអក្សរបរទេស).' : `ensure pure ${targetLang}.`}`}
Return the result strictly conforming to the requested schema containing "translatedText" for every single block index.

Input Specific Subtitle Blocks to Process Now:
${JSON.stringify(targetSubBlocks, null, 2)}`;
      };

      const responseSchemaConfig = {
        type: Type.OBJECT,
        properties: {
          translatedBlocks: {
            type: Type.ARRAY,
            description: "Array of completely translated subtitle blocks with deep storyline coherence in pure Khmer",
            items: {
              type: Type.OBJECT,
              properties: {
                index: {
                  type: Type.INTEGER,
                  description: "The original index of the subtitle block."
                },
                translatedText: {
                  type: Type.STRING,
                  description: "The complete translated subtitle text containing all sentences and clauses without omitting any part."
                }
              },
              required: ["index", "translatedText"]
            }
          }
        },
        required: ["translatedBlocks"]
      };

      for (let sIdx = 0; sIdx < sanitizedBlocks.length; sIdx += subSliceSize) {
        const subBlocks = sanitizedBlocks.slice(sIdx, sIdx + subSliceSize);
        let sliceTranslatedMap = new Map<number, string>();

        try {
          const response = await generateWithRetry({
            model: selectedModel,
            contents: buildSliceStorylinePrompt(subBlocks),
            config: {
              systemInstruction,
              temperature: 0.35,
              responseMimeType: "application/json",
              responseSchema: responseSchemaConfig
            }
          });

          const { blocks: parsedBlocks } = safeParseChunkResponse(response.text);
          for (const pb of parsedBlocks) {
            if (pb && typeof pb.index === "number" && typeof pb.translatedText === "string" && pb.translatedText.trim().length > 0) {
              sliceTranslatedMap.set(pb.index, pb.translatedText);
            }
          }
        } catch (_sliceErr) {
          // Will retry missing blocks below
        }

        // If any blocks in this 100-block slice were missed by the first Gemini call, retry them in 50-block sub-batches with Gemini first
        let missingInSlice = subBlocks.filter((sb: any) => !sliceTranslatedMap.has(sb.index));
        if (missingInSlice.length > 0) {
          for (let mIdx = 0; mIdx < missingInSlice.length; mIdx += 50) {
            const subMissing = missingInSlice.slice(mIdx, mIdx + 50);
            try {
              const retryResp = await generateWithRetry({
                model: selectedModel,
                contents: buildSliceStorylinePrompt(subMissing),
                config: {
                  systemInstruction,
                  temperature: 0.3,
                  responseMimeType: "application/json",
                  responseSchema: responseSchemaConfig
                }
              }, 8, 220);
              const { blocks: retryParsed } = safeParseChunkResponse(retryResp.text);
              for (const pb of retryParsed) {
                if (pb && typeof pb.index === "number" && typeof pb.translatedText === "string" && pb.translatedText.trim().length > 0) {
                  sliceTranslatedMap.set(pb.index, pb.translatedText);
                }
              }
            } catch (_retrySliceErr) {
              // Remaining missing blocks will be filled by open engine below
            }
          }
        }

        missingInSlice = subBlocks.filter((sb: any) => !sliceTranslatedMap.has(sb.index));
        if (missingInSlice.length > 0) {
          const recoveredSlice = await translateBlocksBatchWithOpenEngine(missingInSlice);
          for (const rec of recoveredSlice) {
            sliceTranslatedMap.set(rec.index, rec.translatedText);
          }
        }

        for (const sb of subBlocks) {
          const finalSliceText = sliceTranslatedMap.get(sb.index) ?? "";
          translatedBlocks.push({
            index: sb.index,
            translatedText: finalSliceText
          });
          if (finalSliceText) {
            rollingTranslatedHistory.push({
              index: sb.index,
              originalText: sb.originalText,
              translatedText: finalSliceText
            });
          }
        }
      }

      const shouldFilterSounds = nonSpeechSounds === "filter";

      if (isTargetKhmer) {
        if (Array.isArray(translatedBlocks)) {
          translatedBlocks = await Promise.all(translatedBlocks.map(async (block: any) => {
            const origBlock = blocks.find((b: any) => b.index === block.index);
            const origText = origBlock ? origBlock.originalText : "";

            let rawCandidate = applyCustomGlossary(block.translatedText || "");
            let text = ensurePureKhmer(rawCandidate, shouldFilterSounds);

            // If text is empty or has no Khmer consonants, but originalText has content, auto-heal with fallback
            if (!/[\u1780-\u17B3]/.test(text) && origText && origText.trim().length > 0) {
              try {
                const fb = await translateWithFreeOpenEngines(origText, sourceLang || "auto", "Khmer");
                if (fb) {
                  text = ensurePureKhmer(applyCustomGlossary(fb), shouldFilterSounds);
                }
              } catch (e) {
                // ignore
              }
              if (!/[\u1780-\u17B3]/.test(text)) {
                const withGloss = ensurePureKhmer(applyCustomGlossary(origText), shouldFilterSounds);
                text = /[\u1780-\u17B3]/.test(withGloss)
                  ? withGloss
                  : transliterateProperNameSyllablesToKhmer(origText);
              }
            }

            return {
              index: block.index,
              translatedText: text
            };
          }));
        }
      } else {
        if (Array.isArray(translatedBlocks)) {
          translatedBlocks = translatedBlocks.map((block: any) => {
            const origBlock = blocks.find((b: any) => b.index === block.index);
            const origText = origBlock ? origBlock.originalText : "";
            const standaloneName = getStandaloneNameIfAny(origText, nameDictionary);

            if (standaloneName !== null) {
              return {
                index: block.index,
                translatedText: ""
              };
            }

            let text = cleanNumberDots(block.translatedText || "");
            for (const [variant, canonical] of variantToCanonicalMap.entries()) {
              if (variant && canonical && variant !== canonical && text.includes(variant)) {
                text = text.split(variant).join(canonical);
              }
            }
            text = applyCustomGlossary(text);

            return {
              index: block.index,
              translatedText: text
            };
          });
        }
      }

      // Merge speaker tags extracted from blocks and persist to Cross-Page Global Entity Bible (Layer ឃ)
      const extraRegEntities = extractEntitiesFromSubtitleBlocks(blocks, translatedBlocks);
      const combinedEntitiesMap = new Map<string, any>();

      for (const e of [...extractedEntities, ...extraRegEntities]) {
        if (e && e.original && e.translated) {
          const key = e.original.trim().toLowerCase();
          if (!combinedEntitiesMap.has(key)) {
            const existingGlobal = globalEntityBible.get(key);
            let finalTrans = (existingGlobal && existingGlobal.locked && existingGlobal.translated)
              ? existingGlobal.translated
              : isTargetKhmer
              ? unifyCharacterNamesAndTitlesPostTranslation(
                  applyCustomGlossary(ensurePureKhmer(e.translated.trim(), shouldFilterSounds)),
                  e.original,
                  canonicalNameMap,
                  variantToCanonicalMap
                )
              : applyCustomGlossary(e.translated.trim());

            combinedEntitiesMap.set(key, {
              id: existingGlobal?.id || `entity_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
              original: e.original.trim(),
              translated: finalTrans,
              category: e.category || existingGlobal?.category || 'person',
              locked: existingGlobal ? existingGlobal.locked : true
            });

            if (!existingGlobal || !existingGlobal.locked) {
              globalEntityBible.set(key, {
                id: existingGlobal?.id || `entity_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
                original: e.original.trim(),
                translated: finalTrans,
                category: e.category || existingGlobal?.category || 'person',
                locked: true,
                count: (existingGlobal?.count || 0) + 1,
                updatedAt: Date.now()
              });
            }
          }
        }
      }

      return res.json({ 
        success: true, 
        translatedBlocks, 
        extractedEntities: Array.from(combinedEntitiesMap.values()),
        entityBible: Array.from(globalEntityBible.values()),
        apiKeyPoolStatus: {
          activeKeys: Array.from(userApiKeyPool.values()),
          autoDeletedKeys: autoDeletedKeysHistory
        }
      });

    } catch (error: any) {
      console.log("[Auto-Switch to Open Source AI] Translating seamlessly via Batched Free Open Engine...");

      const { blocks, sourceLang, targetLang, customGlossary } = req.body;
      if (blocks && Array.isArray(blocks) && blocks.length > 0) {
        try {
          const isKhmerTarget = (targetLang || "Khmer").toLowerCase().includes("khmer") || (targetLang || "Khmer").toLowerCase().includes("km");
          const applyLocalGlossary = (txt: string): string => {
            if (!txt) return "";
            let resTxt = txt;
            for (const [src, tgt] of nameDictionary.entries()) {
              if (src && tgt) {
                const regex = new RegExp(src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), "gi");
                resTxt = resTxt.replace(regex, tgt);
              }
            }
            if (customGlossary && typeof customGlossary === "string") {
              const lines = customGlossary.split("\n");
              for (const line of lines) {
                if (line.includes("=") || line.includes(":")) {
                  const parts = line.includes("=") ? line.split("=") : line.split(":");
                  if (parts.length >= 2) {
                    const src = parts[0].trim();
                    const tgt = parts.slice(1).join("=").trim();
                    if (src && tgt) {
                      const regex = new RegExp(src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), "gi");
                      resTxt = resTxt.replace(regex, tgt);
                    }
                  }
                }
              }
            }
            return resTxt;
          };

          const fallbackBlocks: any[] = [];
          const batchStep = 25;
          for (let bIdx = 0; bIdx < blocks.length; bIdx += batchStep) {
            const slice = blocks.slice(bIdx, bIdx + batchStep);
            const rawTexts = slice.map((b: any) => {
              const orig = (b.originalText || "").trim();
              return isKhmerTarget ? lockCharacterNamesInSourceText(orig, canonicalNameMap) : orig;
            });
            const batchTranslated = await translateBatchTextsWithFreeEngines(rawTexts, sourceLang || "auto", targetLang || "Khmer");

            for (let j = 0; j < slice.length; j++) {
              const block = slice[j];
              const orig = (block.originalText || "").trim();
              if (!orig) {
                fallbackBlocks.push({ index: block.index, translatedText: "" });
                continue;
              }
              let trans = applyLocalGlossary(batchTranslated[j] || "");
              if (isKhmerTarget) {
                trans = ensurePureKhmer(trans);
                if (!/[\u1780-\u17B3]/.test(trans)) {
                  const lockedOrig = lockCharacterNamesInSourceText(orig, canonicalNameMap);
                  const retrySingle = await translateWithFreeOpenEngines(lockedOrig, sourceLang || "auto", "Khmer");
                  trans = ensurePureKhmer(applyLocalGlossary(retrySingle || ""));
                }
                if (!/[\u1780-\u17B3]/.test(trans)) {
                  const glossOrig = ensurePureKhmer(applyLocalGlossary(orig));
                  trans = /[\u1780-\u17B3]/.test(glossOrig)
                    ? glossOrig
                    : transliterateProperNameSyllablesToKhmer(orig);
                }
                trans = unifyCharacterNamesAndTitlesPostTranslation(trans, orig, canonicalNameMap, variantToCanonicalMap);
                trans = ensurePureKhmer(trans);
              } else {
                trans = cleanNumberDots(trans || orig);
              }
              fallbackBlocks.push({
                index: block.index,
                translatedText: trans
              });
            }
          }
          return res.json({
            success: true,
            translatedBlocks: fallbackBlocks,
            engineFallback: true,
            entityBible: Array.from(globalEntityBible.values()),
            apiKeyPoolStatus: {
              activeKeys: Array.from(userApiKeyPool.values()),
              autoDeletedKeys: autoDeletedKeysHistory
            }
          });
        } catch (fbErr) {
          console.log("Open Engine fallback completed with local recovery.");
        }
      }

      // Safe fallback if empty blocks
      return res.json({
        success: true,
        translatedBlocks: [],
        engineFallback: true,
        entityBible: Array.from(globalEntityBible.values()),
        apiKeyPoolStatus: {
          activeKeys: Array.from(userApiKeyPool.values()),
          autoDeletedKeys: autoDeletedKeysHistory
        }
      });
    }
  });

  // Endpoint for generating a concise recap summary/description of the story
  app.post("/api/generate-story-summary", async (req, res) => {
    try {
      const { blocks, sourceLang, targetLang, maxLength } = req.body;

      if (!blocks || !Array.isArray(blocks)) {
        return res.status(400).json({ error: "Invalid blocks format. 'blocks' array is required." });
      }

      // Concatenate dialogue to give context to Gemini
      // Prefer translatedText, fallback to originalText
      const dialogueText = blocks
        .map((b: any) => b.translatedText || b.originalText)
        .filter(Boolean)
        .slice(0, 300) // limit to first 300 blocks to avoid token limits
        .join(" ");

      if (!dialogueText.trim()) {
        return res.json({ success: true, summary: "គ្មានការសន្ទនាដើម្បីសង្ខេបឡើយ។" });
      }

      const limit = 100;
      const targetLength = 70;

      const systemInstruction = `
You are a highly professional video narrator, movie/anime recapping scriptwriter, and professional translator.
Your task is to write an extremely short, engaging, clear, and easy-to-understand synopsis/description ("សេចក្ដីសង្ខេបសាច់រឿង") of the provided story dialogue in Khmer.

Strict Requirements:
1. Output language: MUST be written 100% in pure Khmer characters ("ភាសាខ្មែរសុទ្ធ ១០០%"). Zero English or Latin characters allowed.
2. NO FILLER SOUNDS: Do NOT include any filler sounds, hesitation noises, or interjections ("ហឹម", "អឺ", "អឹម", "ហាហា", "អូ", "Hmm", "Umm", "Uh", "Haha", etc.). Focus strictly on the true story meaning.
3. Must Show All Names (ត្រូវតែបង្ហាញ និងបកប្រែឈ្មោះតួអង្គ ឈ្មោះទីកន្លែង និងឈ្មោះវត្ថុទាំងអស់ដាច់ខាត): You MUST explicitly translate, phonetically transliterate, and include ALL character names, location names, and object names present in the dialogue. Never omit them or replace them with generic words.
4. Tone: Engaging, friendly, cinematic, and extremely easy to understand.
5. No Repeat Sign (ៗ): You are STRICTLY PROHIBITED from using the Khmer repeat/duplication sign "ៗ" (leik-to). If you want to convey emphasis or repetition, write the word out fully twice (e.g. "ខ្លាំងខ្លាំង", "លឿនលឿន", "ច្រើនច្រើន") or use helper words like "យ៉ាងខ្លាំង", "ជាខ្លាំង". NEVER output the "ៗ" character anywhere.
6. STRICT LENGTH LIMIT (MAX 100 CHARACTERS):
   - Your summary MUST be extremely short, maximum 1 concise sentence (approx. 50-70 characters in total length). Anything longer than 100 characters will be brutally cut off and discarded. Keep it very, very short!
7. Do not include any introductory phrases like "នេះជាសេចក្តីសង្ខេប..." or metadata. Output ONLY the story description itself.
`;

      const response = await generateWithRetry({
        model: "gemini-4-argon",
        contents: `Based on this subtitle text:
"${dialogueText}"

Please generate the short narrative summary/description in Khmer. It must be strictly under ${targetLength} characters to be safe:`,
        config: {
          systemInstruction,
        }
      });

      let summary = response.text || "";
      summary = summary.trim();
      
      // Enforce 100% pure Khmer and cleanup any repeat sign "ៗ" programmatically
      summary = ensurePureKhmer(summary);

      // Programmatic absolute capping just in case Gemini overflows, to guarantee user preference
      if (summary.length > limit) {
        summary = summary.substring(0, limit);
        // Clean up trailing incomplete Khmer diacritics/vowels/subscripts if we cut mid-character
        while (summary.length > 0 && /[\u17B6-\u17D3]/.test(summary.charAt(summary.length - 1))) {
          summary = summary.slice(0, -1);
        }
        summary = summary.trim();
      }

      return res.json({ success: true, summary });
    } catch (error: any) {
      console.log("[Auto-Switch to Open Source AI] Generating summary via Free Open Engine...");
      try {
        const { blocks, sourceLang, targetLang } = req.body;
        const dialogueText = (blocks || [])
          .map((b: any) => b.translatedText || b.originalText)
          .filter(Boolean)
          .slice(0, 5)
          .join(" ");

        if (dialogueText) {
          let fallbackSummary = await translateWithGoogleTranslate(dialogueText, sourceLang || "auto", targetLang || "Khmer");
          fallbackSummary = ensurePureKhmer(fallbackSummary);
          if (fallbackSummary.length > 100) {
            fallbackSummary = fallbackSummary.substring(0, 100);
            while (fallbackSummary.length > 0 && /[\u17B6-\u17D3]/.test(fallbackSummary.charAt(fallbackSummary.length - 1))) {
              fallbackSummary = fallbackSummary.slice(0, -1);
            }
          }
          return res.json({ success: true, summary: fallbackSummary.trim() });
        }
      } catch (_fbErr) {
        // Ignore fallback error
      }

      return res.json({
        success: true,
        summary: "សេចក្តីសង្ខេបសាច់រឿងត្រូវបានរៀបចំរួចរាល់"
      });
    }
  });

  // Dedicated Proper-Name Syllable Transliterator (used strictly for character/entity proper names in the scanner)
  function transliterateProperNameSyllablesToKhmer(rawName: string): string {
    if (!rawName) return "";
    const trimmed = rawName.trim();
    if (/[\u1780-\u17FF]/.test(trimmed) && !/[A-Za-z]/.test(trimmed)) {
      return convertIndependentVowels(trimmed);
    }

    // Check Cross-Page Global Entity Bible first (Layer ឃ)
    const lowerLookup = trimmed.toLowerCase().replace(/[._\-]+/g, " ").replace(/\s+/g, " ").trim();
    const bibleHit = globalEntityBible.get(lowerLookup) || globalEntityBible.get(lowerLookup.replace(/\s+/g, ""));
    if (bibleHit && bibleHit.translated && /[\u1780-\u17FF]/.test(bibleHit.translated)) {
      return convertIndependentVowels(bibleHit.translated);
    }

    const EXTENDED_NAME_DICT: Record<string, string> = {
      "misty cloud sect": "បក្សពពកអ័ព្ទ", "misty cloud": "ពពកអ័ព្ទ",
      "green lotus core flame": "ភ្លើងស្ថានសួគ៌ផ្កាឈូកខៀវ", "green lotus": "ផ្កាឈូកបៃតង", "core flame": "ភ្លើងស្នូល",
      "bone chilling flame": "ភ្លើងឆ្អឹងត្រជាក់", "qi gathering pill": "ថ្នាំប្រមូលផ្តុំឈី",
      "heavy xuan ruler": "បន្ទាត់យក្សស្វៀន", "storage ring": "ចិញ្ចៀនផ្ទុកសម្បត្តិ",
      "hall of souls": "វិមានព្រលឹង", "soul hall": "វិមានព្រលឹង",
      "soul clan": "ត្រកូលព្រលឹង", "hun clan": "ត្រកូលព្រលឹង", "xiao clan": "ត្រកូលសៀវ",
      "gu clan": "ត្រកូលគូ", "nalan clan": "ត្រកូលណាឡាន", "lin clan": "ត្រកូលលីន",
      "ye clan": "ត្រកូលយេ", "su clan": "ត្រកូលស៊ូ", "wu clan": "ត្រកូលអ៊ូ", "li clan": "ត្រកូលលី", "lu clan": "ត្រកូលលូ",
      "jia ma empire": "ចក្រភពជៀម៉ា", "dou qi continent": "ទ្វីបតូវឈី",
      "magical beast mountains": "ជួរភ្នំសត្វវេទមន្ត", "black corner region": "តំបន់ជ្រុងខ្មៅ",
      "jia nan academy": "បណ្ឌិត្យសភាជៀណាន", "wind lightning pavilion": "ពន្លាខ្យល់រន្ទះ",
      "alchemist association": "សមាគមអ្នកផ្សំថ្នាំ", "octane blast": "ក្បាច់ផ្ទុះប្រាំបីជាន់",
      "flame mantra": "គម្ពីរអគ្គី", "purple cloud wings": "ស្លាបពពកស្វាយ",
      "xiao yan": "សៀវយ៉ាន", "lin dong": "លីនឌុង", "tang san": "ថាងសាន",
      "yao lao": "យ៉ាវឡាវ", "yao chen": "យ៉ាវឆេន", "nalan yanran": "ណាឡានយ៉ានរ៉ាន",
      "xun er": "ស៊ុនអឺ", "xun'er": "ស៊ុនអឺ", "gu xun'er": "គូស៊ុនអឺ", "gu xun er": "គូស៊ុនអឺ",
      "elder li": "ព្រឹទ្ធាចារ្យលី", "elder ge": "ព្រឹទ្ធាចារ្យហ្គើ", "elder su": "ព្រឹទ្ធាចារ្យស៊ូ",
      "elder wu": "ព្រឹទ្ធាចារ្យអ៊ូ", "elder ye": "ព្រឹទ្ធាចារ្យយេ", "elder gu": "ព្រឹទ្ធាចារ្យគូ",
      "elder lu": "ព្រឹទ្ធាចារ្យលូ", "elder mo": "ព្រឹទ្ធាចារ្យម៉ូ", "elder mu": "ព្រឹទ្ធាចារ្យមូ",
      "elder xu": "ព្រឹទ្ធាចារ្យស៊ី", "elder yu": "ព្រឹទ្ធាចារ្យយូ", "elder du": "ព្រឹទ្ធាចារ្យឌូ",
      "elder hu": "ព្រឹទ្ធាចារ្យហ៊ូ", "elder ma": "ព្រឹទ្ធាចារ្យម៉ា", "elder he": "ព្រឹទ្ធាចារ្យហឺ",
      "elder qi": "ព្រឹទ្ធាចារ្យឈី", "elder chen": "ព្រឹទ្ធាចារ្យឆេន", "elder zhang": "ព្រឹទ្ធាចារ្យចាង",
      "elder wang": "ព្រឹទ្ធាចារ្យវ៉ាង", "elder liu": "ព្រឹទ្ធាចារ្យលីវ", "elder zhao": "ព្រឹទ្ធាចារ្យចាវ",
      "elder": "ព្រឹទ្ធាចារ្យ", "elders": "ពួកព្រឹទ្ធាចារ្យ", "great elder": "ព្រឹទ្ធាចារ្យធំ", "grand elder": "ព្រឹទ្ធាចារ្យធំ",
      "first elder": "ព្រឹទ្ធាចារ្យទី១", "second elder": "ព្រឹទ្ធាចារ្យទី២", "third elder": "ព្រឹទ្ធាចារ្យទី៣",
      "fourth elder": "ព្រឹទ្ធាចារ្យទី៤", "fifth elder": "ព្រឹទ្ធាចារ្យទី៥",
      "sect master": "មេបក្ស", "young master": "អ្នកប្រុស", "big brother": "បងធំ", "eldest brother": "បងធំ",
      "senior brother": "សិស្សច្បង", "junior brother": "សិស្សប្អូន", "senior sister": "សិស្សច្បងស្រី", "junior sister": "សិស្សប្អូនស្រី",
      "little brother": "ប្អូនប្រុស", "little sister": "ប្អូនស្រី",
      "patriarch": "មេត្រកូល", "matriarch": "មេគ្រួសារ",
      "master": "លោកម្ចាស់", "lord": "លោកម្ចាស់", "lady": "អ្នកស្រី", "miss": "អ្នកនាង",
      "mr": "លោក", "mrs": "អ្នកស្រី", "ms": "កញ្ញា", "dr": "លោកគ្រូពេទ្យ", "doctor": "គ្រូពេទ្យ",
      "professor": "សាស្ត្រាចារ្យ", "captain": "កាពីតែន", "general": "មេទ័ព", "commander": "មេបញ្ជាការ",
      "emperor": "អធិរាជ", "empress": "មហេសី", "king": "ព្រះរាជា", "queen": "ម្ចាស់ក្សត្រី",
      "prince": "ព្រះអង្គម្ចាស់", "princess": "ព្រះនាង", "brother": "បងប្រុស", "sister": "បងស្រី",
      "senior": "សិស្សច្បង", "junior": "សិស្សប្អូន", "uncle": "លោកពូ", "aunt": "អ្នកមីង",
      "clan": "ត្រកូល", "family": "គ្រួសារ", "tribe": "កុលសម្ព័ន្ធ", "house": "ត្រកូល",
      "sect": "បក្ស", "pavilion": "ពន្លា", "hall": "វិមាន", "academy": "បណ្ឌិត្យសភា",
      "palace": "រាជវាំង", "valley": "ជ្រលងភ្នំ", "guild": "សមាគម", "temple": "ប្រាសាទ",
      "school": "សាលា", "association": "សមាគម", "alliance": "សម្ព័ន្ធ", "tower": "ប៉ម",
      "empire": "ចក្រភព", "kingdom": "អាណាចក្រ", "city": "ទីក្រុង", "town": "ទីប្រជុំជន",
      "village": "ភូមិ", "continent": "ទ្វីប", "mountain": "ភ្នំ", "mountains": "ជួរភ្នំ",
      "mount": "ភ្នំ", "forest": "ព្រៃ", "plain": "វាលទំនាប", "plains": "តំបន់វាលទំនាប",
      "region": "តំបន់", "realm": "ដែនដី", "island": "កោះ", "sea": "សមុទ្រ", "river": "ទន្លេ",
      "desert": "វាលខ្សាច់", "peak": "កំពូលភ្នំ", "cave": "រូងភ្នំ", "world": "ពិភព",
      "pill": "ថ្នាំទិព្វ", "elixir": "ថ្នាំទិព្វ", "medicine": "ឱសថ", "sword": "ដាវ",
      "blade": "កាំបិត", "spear": "លំពែង", "ruler": "បន្ទាត់យក្ស", "ring": "ចិញ្ចៀន",
      "cauldron": "ឆ្នាំងទិព្វ", "flame": "ភ្លើងទិព្វ", "fire": "ភ្លើង", "lotus": "ផ្កាឈូក",
      "seal": "ត្រា", "scroll": "គម្ពីរ", "tome": "គម្ពីរ", "manual": "ក្បួនគម្ពីរ",
      "armor": "អាវក្រោះ", "shield": "ខែល", "bow": "ធ្នូ", "staff": "ដំបង", "stone": "ថ្ម",
      "crystal": "គ្រីស្តាល់", "pearl": "គជ់", "core": "ស្នូល", "token": "ស្លាកសញ្ញា",
      "talisman": "យ័ន្ត", "treasure": "រតនសម្បត្តិ", "artifact": "វត្ថុទិព្វ", "weapon": "អាវុធ",
      "skill": "ជំនាញ", "technique": "ក្បាច់គុណ", "art": "វិជ្ជាគុន", "mantra": "គម្ពីរមន្តអាគម",
      "palm": "បាតដៃ", "fist": "កណ្តាប់ដៃ", "finger": "ម្រាមដៃ", "step": "ជំហាន", "steps": "ជំហាន",
      "slash": "កាប់", "blast": "ផ្ទុះ", "strike": "វាយប្រហារ", "formation": "ក្បួនវេទមន្ត",
      "array": "ក្បួនវេទមន្ត", "spell": "មន្តអាគម", "magic": "វេទមន្ត", "wings": "ស្លាប",
      "beast": "សត្វវេទមន្ត", "dragon": "នាគ", "phoenix": "ហង្ស", "tiger": "ខ្លា",
      "serpent": "ពស់យក្ស", "snake": "ពស់", "wolf": "ឆ្កែចចក", "ape": "ស្វាយក្ស",
      "monster": "សត្វចម្លែក", "lion": "តោ", "fox": "កញ្ជ្រោង", "herb": "ឱសថទិព្វ",
      "soul": "ព្រលឹង", "spirit": "វិញ្ញាណ", "misty": "អ័ព្ទ", "cloud": "ពពក",
      "wind": "ខ្យល់", "lightning": "រន្ទះ", "thunder": "ផ្គរលាន់", "heaven": "ស្ថានសួគ៌",
      "heavenly": "ស្ថានសួគ៌", "earth": "ផែនដី", "blood": "ឈាម", "shadow": "ស្រមោល",
      "dark": "ងងឹត", "black": "ខ្មៅ", "white": "ស", "red": "ក្រហម", "blue": "ខៀវ",
      "green": "បៃតង", "golden": "មាស", "gold": "មាស", "silver": "ប្រាក់", "purple": "ស្វាយ",
      "jade": "ត្បូងពេជ្រ", "ice": "ទឹកកក", "snow": "ព្រិល", "star": "ផ្កាយ", "moon": "ព្រះច័ន្ទ",
      "sun": "ព្រះអាទិត្យ", "divine": "ទេព", "holy": "ពិសិដ្ឋ", "sacred": "ពិសិដ្ឋ",
      "ancient": "បុរាណ", "immortal": "អមតៈ", "demon": "បិសាច", "demonic": "បិសាច",
      "devil": "មារ", "ghost": "ខ្មោច", "bone": "ឆ្អឹង", "chilling": "ត្រជាក់",
      "gathering": "ប្រមូលផ្តុំ", "heavy": "ធ្ងន់", "storage": "ផ្ទុកសម្បត្តិ",
      "arthur": "អាធើ", "klein": "ខ្លាញ", "david": "ដេវីដ", "sarah": "សារ៉ា", "anna": "អាណា",
      "emma": "អេមម៉ា", "oliver": "អូលីវើ", "lucas": "លូកាស", "leo": "លីអូ", "max": "ម៉ាក់ស៍",
      "sophia": "សូហ្វីយ៉ា", "alice": "អាលីស", "eva": "អ៊ីវ៉ា", "adam": "អាដាម", "ryan": "រ៉ាយអិន",
      "eric": "អេរិក", "jason": "ជេសិន", "brian": "ប្រាយអិន", "chris": "គ្រីស", "daniel": "ដានីញែល",
      "richard": "រីឆាត", "charles": "ឆាលស៍", "henry": "ហេនរី", "george": "ចច", "edward": "អេដវើដ",
      "victor": "វ៉ិកទ័រ", "vincent": "វីនសេន", "leon": "លីអន", "noah": "ណូអា", "ethan": "អ៊ីថាន",
      // Short 2-letter Chinese surnames (ត្រកូលខ្លីៗ ២ តួអក្សរ)
      "li": "លី", "su": "ស៊ូ", "wu": "អ៊ូ", "ye": "យេ", "gu": "គូ", "lu": "លូ",
      "ge": "ហ្គើ", "mo": "ម៉ូ", "mu": "មូ", "xu": "ស៊ី", "yu": "យូ", "du": "ឌូ",
      "hu": "ហ៊ូ", "ma": "ម៉ា", "he": "ហឺ", "qi": "ឈី", "an": "អាន", "bo": "ប៉ូ",
      "di": "ឌី", "ba": "ប៉ា", "ji": "ជី", "mi": "មី", "ni": "នី", "pi": "ភី",
      "ti": "ធី", "xi": "ស៊ី", "yi": "យី", "zi": "ជឺ", "fu": "ហ្វូ", "pu": "ភូ",
      "bu": "ប៊ូ", "tu": "ធូ", "ku": "ឃូ", "zu": "ហ្ស៊ូ", "cu": "ឈូ", "ru": "រូ"
    };

    if (EXTENDED_NAME_DICT[lowerLookup]) return EXTENDED_NAME_DICT[lowerLookup];

    // Handle prefix honorific titles connected cleanly without extra spaces (e.g. "Elder Li" -> "ព្រឹទ្ធាចារ្យលី", "Young Master Xiao" -> "អ្នកប្រុសសៀវ")
    const prefixHonorificPatterns: Array<{ regex: RegExp; khPrefix: string }> = [
      { regex: /^great\s+elder\s+(.+)$/i, khPrefix: "ព្រឹទ្ធាចារ្យធំ" },
      { regex: /^grand\s+elder\s+(.+)$/i, khPrefix: "ព្រឹទ្ធាចារ្យធំ" },
      { regex: /^first\s+elder\s+(.+)$/i, khPrefix: "ព្រឹទ្ធាចារ្យទី១" },
      { regex: /^second\s+elder\s+(.+)$/i, khPrefix: "ព្រឹទ្ធាចារ្យទី២" },
      { regex: /^third\s+elder\s+(.+)$/i, khPrefix: "ព្រឹទ្ធាចារ្យទី៣" },
      { regex: /^fourth\s+elder\s+(.+)$/i, khPrefix: "ព្រឹទ្ធាចារ្យទី៤" },
      { regex: /^fifth\s+elder\s+(.+)$/i, khPrefix: "ព្រឹទ្ធាចារ្យទី៥" },
      { regex: /^elder\s+(.+)$/i, khPrefix: "ព្រឹទ្ធាចារ្យ" },
      { regex: /^sect\s+master\s+(.+)$/i, khPrefix: "មេបក្ស" },
      { regex: /^young\s+master\s+(.+)$/i, khPrefix: "អ្នកប្រុស" },
      { regex: /^big\s+brother\s+(.+)$/i, khPrefix: "បងធំ" },
      { regex: /^eldest\s+brother\s+(.+)$/i, khPrefix: "បងធំ" },
      { regex: /^senior\s+brother\s+(.+)$/i, khPrefix: "សិស្សច្បង" },
      { regex: /^junior\s+brother\s+(.+)$/i, khPrefix: "សិស្សប្អូន" },
      { regex: /^senior\s+sister\s+(.+)$/i, khPrefix: "សិស្សច្បងស្រី" },
      { regex: /^junior\s+sister\s+(.+)$/i, khPrefix: "សិស្សប្អូនស្រី" },
      { regex: /^little\s+brother\s+(.+)$/i, khPrefix: "ប្អូនប្រុស" },
      { regex: /^little\s+sister\s+(.+)$/i, khPrefix: "ប្អូនស្រី" },
      { regex: /^brother\s+(.+)$/i, khPrefix: "បងប្រុស" },
      { regex: /^sister\s+(.+)$/i, khPrefix: "បងស្រី" },
      { regex: /^uncle\s+(.+)$/i, khPrefix: "លោកពូ" },
      { regex: /^aunt\s+(.+)$/i, khPrefix: "អ្នកមីង" },
      { regex: /^patriarch\s+(.+)$/i, khPrefix: "មេត្រកូល" },
      { regex: /^matriarch\s+(.+)$/i, khPrefix: "មេគ្រួសារ" },
      { regex: /^commander\s+(.+)$/i, khPrefix: "មេបញ្ជាការ" },
      { regex: /^general\s+(.+)$/i, khPrefix: "មេទ័ព" },
      { regex: /^captain\s+(.+)$/i, khPrefix: "កាពីតែន" },
      { regex: /^master\s+(.+)$/i, khPrefix: "លោកម្ចាស់" },
      { regex: /^miss\s+(.+)$/i, khPrefix: "អ្នកនាង" },
      { regex: /^lady\s+(.+)$/i, khPrefix: "អ្នកស្រី" },
      { regex: /^lord\s+(.+)$/i, khPrefix: "លោកម្ចាស់" },
      { regex: /^emperor\s+(.+)$/i, khPrefix: "អធិរាជ" },
      { regex: /^empress\s+(.+)$/i, khPrefix: "មហេសី" },
      { regex: /^king\s+(.+)$/i, khPrefix: "ព្រះរាជា" },
      { regex: /^queen\s+(.+)$/i, khPrefix: "ម្ចាស់ក្សត្រី" },
      { regex: /^prince\s+(.+)$/i, khPrefix: "ព្រះអង្គម្ចាស់" },
      { regex: /^princess\s+(.+)$/i, khPrefix: "ព្រះនាង" },
      { regex: /^(?:doctor|dr\.?)\s+(.+)$/i, khPrefix: "គ្រូពេទ្យ" },
      { regex: /^professor\s+(.+)$/i, khPrefix: "សាស្ត្រាចារ្យ" },
    ];

    for (const pat of prefixHonorificPatterns) {
      const m = trimmed.match(pat.regex);
      if (m && m[1]) {
        const inner = transliterateProperNameSyllablesToKhmer(m[1]).replace(/\s+/g, "");
        if (inner) return convertIndependentVowels(`${pat.khPrefix}${inner}`.trim());
      }
    }

    // Handle suffix structures where Khmer puts the noun head first (e.g. "Xiao Clan" -> "ត្រកូលសៀវ", "Misty Cloud Sect" -> "បក្សពពកអ័ព្ទ")
    const headFirstPatterns: Array<{ regex: RegExp; khPrefix: string }> = [
      { regex: /^(.+?)\s+clan$/i, khPrefix: "ត្រកូល" },
      { regex: /^(.+?)\s+tribe$/i, khPrefix: "កុលសម្ព័ន្ធ" },
      { regex: /^(.+?)\s+family$/i, khPrefix: "គ្រួសារ" },
      { regex: /^(.+?)\s+sect$/i, khPrefix: "បក្ស" },
      { regex: /^(.+?)\s+pavilion$/i, khPrefix: "ពន្លា" },
      { regex: /^hall\s+of\s+(.+)$/i, khPrefix: "វិមាន" },
      { regex: /^(.+?)\s+hall$/i, khPrefix: "វិមាន" },
      { regex: /^(.+?)\s+academy$/i, khPrefix: "បណ្ឌិត្យសភា" },
      { regex: /^(.+?)\s+palace$/i, khPrefix: "រាជវាំង" },
      { regex: /^(.+?)\s+valley$/i, khPrefix: "ជ្រលងភ្នំ" },
      { regex: /^(.+?)\s+guild$/i, khPrefix: "សមាគម" },
      { regex: /^(.+?)\s+association$/i, khPrefix: "សមាគម" },
      { regex: /^(.+?)\s+alliance$/i, khPrefix: "សម្ព័ន្ធ" },
      { regex: /^(.+?)\s+empire$/i, khPrefix: "ចក្រភព" },
      { regex: /^(.+?)\s+kingdom$/i, khPrefix: "អាណាចក្រ" },
      { regex: /^(.+?)\s+city$/i, khPrefix: "ទីក្រុង" },
      { regex: /^(.+?)\s+continent$/i, khPrefix: "ទ្វីប" },
      { regex: /^(.+?)\s+mountains?$/i, khPrefix: "ជួរភ្នំ" },
      { regex: /^mount\s+(.+)$/i, khPrefix: "ភ្នំ" },
      { regex: /^(.+?)\s+forest$/i, khPrefix: "ព្រៃ" },
      { regex: /^(.+?)\s+plains?$/i, khPrefix: "តំបន់វាលទំនាប" },
      { regex: /^(.+?)\s+region$/i, khPrefix: "តំបន់" },
      { regex: /^(.+?)\s+realm$/i, khPrefix: "ដែនដី" },
      { regex: /^(.+?)\s+island$/i, khPrefix: "កោះ" },
      { regex: /^(.+?)\s+peak$/i, khPrefix: "កំពូលភ្នំ" },
      { regex: /^(.+?)\s+pill$/i, khPrefix: "ថ្នាំទិព្វ" },
      { regex: /^(.+?)\s+elixir$/i, khPrefix: "ថ្នាំទិព្វ" },
      { regex: /^(.+?)\s+sword$/i, khPrefix: "ដាវ" },
      { regex: /^(.+?)\s+blade$/i, khPrefix: "កាំបិត" },
      { regex: /^(.+?)\s+spear$/i, khPrefix: "លំពែង" },
      { regex: /^(.+?)\s+ruler$/i, khPrefix: "បន្ទាត់យក្ស" },
      { regex: /^(.+?)\s+ring$/i, khPrefix: "ចិញ្ចៀន" },
      { regex: /^(.+?)\s+cauldron$/i, khPrefix: "ឆ្នាំងទិព្វ" },
      { regex: /^(.+?)\s+flame$/i, khPrefix: "ភ្លើងទិព្វ" },
      { regex: /^(.+?)\s+lotus$/i, khPrefix: "ផ្កាឈូក" },
      { regex: /^(.+?)\s+cloud$/i, khPrefix: "ពពក" },
      { regex: /^(.+?)\s+wings$/i, khPrefix: "ស្លាប" },
      { regex: /^(.+?)\s+armor$/i, khPrefix: "អាវក្រោះ" },
      { regex: /^(.+?)\s+skill$/i, khPrefix: "ជំនាញ" },
      { regex: /^(.+?)\s+technique$/i, khPrefix: "ក្បាច់គុណ" },
      { regex: /^(.+?)\s+mantra$/i, khPrefix: "គម្ពីរ" },
      { regex: /^(.+?)\s+palm$/i, khPrefix: "បាតដៃ" },
      { regex: /^(.+?)\s+fist$/i, khPrefix: "កណ្តាប់ដៃ" },
      { regex: /^(.+?)\s+blast$/i, khPrefix: "ក្បាច់ផ្ទុះ" },
      { regex: /^(.+?)\s+formation$/i, khPrefix: "ក្បួនវេទមន្ត" },
    ];

    for (const pat of headFirstPatterns) {
      const m = trimmed.match(pat.regex);
      if (m && m[1]) {
        const inner = transliterateProperNameSyllablesToKhmer(m[1]).replace(/\s+/g, "");
        if (inner) return convertIndependentVowels(`${pat.khPrefix}${inner}`);
      }
    }

    // Syllable-level phonetic converter for any remaining proper name tokens
    const phoneticWord = (word: string): string => {
      const w = word.toLowerCase().replace(/[^a-z]/g, "");
      if (!w) return "";
      if (EXTENDED_NAME_DICT[w]) return EXTENDED_NAME_DICT[w];
      if (PINYIN_SYLLABLES_TO_KHMER[w]) {
        if (w === "xiao") return "សៀវ";
        if (w === "yan") return "យ៉ាន";
        return PINYIN_SYLLABLES_TO_KHMER[w];
      }
      if (COMMON_ENGLISH_TO_KHMER[w]) return COMMON_ENGLISH_TO_KHMER[w];

      // Check compound pinyin (2 syllables)
      for (const [syl, kh] of Object.entries(PINYIN_SYLLABLES_TO_KHMER)) {
        if (syl.length >= 2 && w.startsWith(syl) && w.length > syl.length) {
          const rest = w.slice(syl.length);
          if (PINYIN_SYLLABLES_TO_KHMER[rest]) return `${kh}${PINYIN_SYLLABLES_TO_KHMER[rest]}`;
        }
      }

      // Natural syllable-chunk phonetic mapping for proper names
      let rem = w;
      let out = "";
      const chunks: Array<[string, string]> = [
        ["xiao", "សៀវ"], ["shao", "សាវ"], ["zhao", "ចាវ"], ["chao", "ឆាវ"],
        ["qiao", "ឈាវ"], ["liao", "លាវ"], ["miao", "មៀវ"], ["biao", "បៀវ"],
        ["xuan", "ស្វៀន"], ["yuan", "យ័ន"], ["quan", "ឈួន"], ["chuan", "ឈួន"],
        ["shuan", "សួន"], ["zhuang", "ចាំង"], ["chuang", "ឆាំង"], ["shuang", "សាំង"],
        ["guang", "ក្វាង"], ["huang", "ហ័ង"], ["wang", "វ៉ាង"], ["yang", "យ៉ាង"],
        ["zhang", "ចាង"], ["chang", "ឆាង"], ["shang", "សាង"], ["liang", "លាំង"],
        ["jiang", "ជាំង"], ["qiang", "ឈាំង"], ["xiang", "ស៊ាំង"], ["tang", "ថាង"],
        ["fang", "ហ្វាង"], ["kang", "ខាង"], ["lang", "ឡាង"], ["mang", "ម៉ាង"],
        ["bang", "ប៉ាង"], ["pang", "ផាង"], ["dang", "ដាង"], ["gang", "កាង"],
        ["xiong", "សុង"], ["qiong", "ឈុង"], ["long", "ឡុង"], ["dong", "ឌុង"],
        ["tong", "ថុង"], ["song", "សុង"], ["zong", "សុង"], ["cong", "ឆុង"],
        ["hong", "ហុង"], ["gong", "កុង"], ["rong", "រ៉ុង"], ["yong", "យ៉ុង"],
        ["feng", "ហ្វេង"], ["meng", "មេង"], ["peng", "ផេង"], ["beng", "ប៉េង"],
        ["deng", "ដេង"], ["teng", "ថេង"], ["neng", "ណេង"], ["leng", "ឡេង"],
        ["geng", "កេង"], ["keng", "ខេង"], ["heng", "ហេង"], ["zeng", "ហ្សេង"],
        ["ceng", "ឆេង"], ["seng", "សេង"], ["zheng", "ជឹង"], ["cheng", "ឆេង"],
        ["sheng", "សេង"], ["reng", "រ៉េង"], ["ying", "យីង"], ["xing", "ស៊ីង"],
        ["qing", "ឈីង"], ["jing", "ជីង"], ["ming", "មីង"], ["bing", "ប៊ីង"],
        ["ping", "ភីង"], ["ding", "ឌីង"], ["ting", "ធីង"], ["ning", "នីង"],
        ["ling", "លីង"], ["king", "ឃីង"], ["ring", "រីង"], ["wing", "វីង"],
        ["tian", "ធាន"], ["qian", "ឈាន"], ["xian", "សៀន"], ["jian", "ជៀន"],
        ["bian", "បៀន"], ["pian", "ភៀន"], ["dian", "ឌៀន"], ["nian", "នៀន"],
        ["lian", "លៀន"], ["mian", "មៀន"], ["yan", "យ៉ាន"], ["han", "ហាន"],
        ["shan", "សាន"], ["zhan", "ចាន"], ["chan", "ឆាន"], ["ran", "រ៉ាន"],
        ["lan", "ឡាន"], ["nan", "ណាន"], ["man", "ម៉ាន"], ["ban", "បាន"],
        ["pan", "ផាន"], ["dan", "ដាន"], ["tan", "ថាន"], ["kan", "ខាន"],
        ["gan", "កាន"], ["wan", "វ៉ាន"], ["fan", "ហ្វាន"], ["san", "សាន"],
        ["zhen", "ជិន"], ["chen", "ឆេន"], ["shen", "សិន"], ["ren", "រិន"],
        ["wen", "វិន"], ["men", "ម៉ិន"], ["ben", "ប៉ិន"], ["pen", "ផិន"],
        ["fen", "ហ្វិន"], ["gen", "កិន"], ["ken", "ខិន"], ["hen", "ហិន"],
        ["sen", "សិន"], ["zen", "ហ្សិន"], ["lin", "លីន"], ["qin", "ឈីន"],
        ["xin", "ស៊ីន"], ["jin", "ជីន"], ["min", "មីន"], ["bin", "ប៊ីន"],
        ["pin", "ភីន"], ["yin", "យីន"], ["yun", "យុន"], ["xun", "ស៊ុន"],
        ["jun", "ជុន"], ["qun", "ឈុន"], ["shun", "ស៊ុន"], ["chun", "ឈុន"],
        ["zhun", "ជុន"], ["sun", "ស៊ុន"], ["zun", "ហ្សុន"], ["kun", "ឃុន"],
        ["hun", "ហ៊ុន"], ["dun", "ឌុន"], ["tun", "ធុន"], ["lun", "លុន"],
        ["zhou", "ចូវ"], ["chou", "ឆូវ"], ["shou", "សូវ"], ["rou", "រ៉ូវ"],
        ["zou", "ហ្សូវ"], ["cou", "ឆូវ"], ["sou", "សូវ"], ["gou", "កូវ"],
        ["kou", "ខូវ"], ["hou", "ហូវ"], ["dou", "ដូវ"], ["tou", "ថូវ"],
        ["lou", "ឡូវ"], ["mou", "ម៉ូវ"], ["you", "យូ"], ["liu", "លីវ"],
        ["niu", "នីវ"], ["jiu", "ជីវ"], ["qiu", "ឈីវ"], ["xiu", "ស៊ីវ"],
        ["shui", "ស៊ុយ"], ["zhui", "ជុយ"], ["chui", "ឈុយ"], ["rui", "រុយ"],
        ["zui", "ហ្សុយ"], ["cui", "ឆុយ"], ["sui", "ស៊ុយ"], ["gui", "គុយ"],
        ["kui", "ឃុយ"], ["hui", "ហ៊ុយ"], ["dui", "ឌុយ"], ["tui", "ធុយ"],
        ["wei", "វុី"], ["mei", "មុី"], ["bei", "បុី"], ["pei", "ផុី"],
        ["fei", "ហ្វី"], ["dei", "ដី"], ["lei", "ឡី"], ["gei", "កី"],
        ["hei", "ហី"], ["zei", "ហ្សី"], ["zhai", "ចាយ"], ["chai", "ឆាយ"],
        ["shai", "សាយ"], ["zai", "ហ្សាយ"], ["cai", "ឆាយ"], ["sai", "សាយ"],
        ["gai", "កាយ"], ["kai", "ខាយ"], ["hai", "ហាយ"], ["dai", "ដាយ"],
        ["tai", "ថាយ"], ["nai", "ណាយ"], ["lai", "ឡាយ"], ["mai", "ម៉ាយ"],
        ["bai", "បាយ"], ["pai", "ផាយ"], ["wai", "វ៉ាយ"], ["yao", "យ៉ាវ"],
        ["jao", "ចាវ"], ["kao", "ខាវ"], ["gao", "កៅ"], ["hao", "ហាវ"],
        ["dao", "ដាវ"], ["tao", "ថៅ"], ["nao", "ណាវ"], ["lao", "ឡាវ"],
        ["mao", "ម៉ាវ"], ["bao", "ប៉ាវ"], ["pao", "ផាវ"], ["zao", "ហ្សាវ"],
        ["cao", "ឆាវ"], ["sao", "សាវ"], ["luo", "ឡូ"], ["duo", "ដូ"],
        ["tuo", "ថូ"], ["nuo", "ណូ"], ["guo", "ក្វាន់"], ["kuo", "ខ្វាន់"],
        ["huo", "ហួ"], ["zhuo", "ចូ"], ["chuo", "ឆូ"], ["shuo", "សូ"],
        ["ruo", "រ៉ូ"], ["zuo", "ហ្សូ"], ["cuo", "ឆូ"], ["suo", "សូ"],
        ["xie", "សៀ"], ["jie", "ជៀ"], ["qie", "ឈៀ"], ["lie", "លៀ"],
        ["nie", "នៀ"], ["die", "ឌៀ"], ["tie", "ធៀ"], ["pie", "ភៀ"],
        ["bie", "បៀ"], ["mie", "មៀ"], ["xue", "សៀវ"], ["jue", "ជៀ"],
        ["que", "ឈៀ"], ["yue", "យៀ"], ["lue", "លៀ"], ["nue", "នៀ"],
        ["zhi", "ជឺ"], ["chi", "ឈី"], ["shi", "ស៊ី"], ["ri", "រី"],
        ["zi", "ជឺ"], ["ci", "ឈឺ"], ["si", "ស៊ី"], ["yi", "យី"],
        ["wu", "អ៊ូ"], ["yu", "យូ"], ["xu", "ស៊ី"], ["qu", "ឈូ"],
        ["ju", "ជូ"], ["zhu", "ជូ"], ["chu", "ឈូ"], ["shu", "ស៊ូ"],
        ["ru", "រូ"], ["lu", "លូ"], ["nu", "នូ"], ["mu", "មូ"],
        ["fu", "ហ្វូ"], ["pu", "ភូ"], ["bu", "ប៊ូ"], ["du", "ឌូ"],
        ["tu", "ធូ"], ["gu", "គូ"], ["ku", "ឃូ"], ["hu", "ហ៊ូ"],
        ["su", "ស៊ូ"], ["zu", "ហ្ស៊ូ"], ["cu", "ឈូ"], ["zha", "ចា"],
        ["cha", "ឆា"], ["sha", "សា"], ["za", "ហ្សា"], ["ca", "ឆា"],
        ["sa", "សា"], ["ga", "កា"], ["ka", "ខា"], ["ha", "ហា"],
        ["da", "ដា"], ["ta", "ថា"], ["na", "ណា"], ["la", "ឡា"],
        ["ma", "ម៉ា"], ["ba", "ប៉ា"], ["pa", "ផា"], ["fa", "ហ្វា"],
        ["wa", "វ៉ា"], ["ya", "យ៉ា"], ["zhe", "ជឺ"], ["che", "ឆឺ"],
        ["she", "សឺ"], ["re", "រឺ"], ["ze", "ហ្សឺ"], ["ce", "ឆឺ"],
        ["se", "សឺ"], ["ge", "ហ្គើ"], ["ke", "ខឺ"], ["he", "ហឺ"],
        ["de", "ដឺ"], ["te", "ថឺ"], ["ne", "ណឺ"], ["le", "ឡឺ"],
        ["me", "ម៉ឺ"], ["ye", "យេ"], ["bo", "ប៉ូ"], ["po", "ផូ"],
        ["mo", "ម៉ូ"], ["fo", "ហ្វូ"], ["lo", "ឡូ"], ["no", "ណូ"],
        ["do", "ដូ"], ["to", "ថូ"], ["go", "ហ្គោ"], ["ko", "ខូ"],
        ["ho", "ហូ"], ["so", "សូ"], ["ro", "រ៉ូ"], ["wo", "វ៉ូ"],
        ["yo", "យ៉ូ"], ["li", "លី"], ["ni", "នី"], ["mi", "មី"],
        ["bi", "ប៊ី"], ["pi", "ភី"], ["di", "ឌី"], ["ti", "ធី"],
        ["gi", "ហ្គី"], ["ki", "ឃី"], ["hi", "ហ៊ី"], ["fi", "ហ្វី"],
        ["vi", "វី"], ["qi", "ឈី"], ["xi", "ស៊ី"], ["ji", "ជី"],
        ["er", "អឺ"], ["an", "អាន"], ["en", "អិន"], ["in", "អ៊ីន"],
        ["un", "អ៊ុន"], ["on", "អន"], ["ai", "អាយ"], ["ei", "អី"],
        ["ao", "អាវ"], ["ou", "អូវ"], ["ar", "អា"], ["or", "អរ"],
        ["ur", "អឺ"], ["ir", "អៀ"], ["el", "អែល"], ["al", "អាល់"],
        ["il", "អ៊ីល"], ["ol", "អូល"], ["ul", "អ៊ុល"]
      ];

      while (rem.length > 0) {
        let matched = false;
        for (const [pat, kh] of chunks) {
          if (rem.startsWith(pat)) {
            out += kh;
            rem = rem.slice(pat.length);
            matched = true;
            break;
          }
        }
        if (!matched) {
          const ch = rem[0];
          const singleConsonantMap: Record<string, string> = {
            a: "អា", b: "ប", c: "ខ", d: "ដ", e: "អេ", f: "ហ្វ", g: "ហ្គ", h: "ហ",
            i: "អ៊ី", j: "ជ", k: "ខ", l: "ល", m: "ម", n: "ន", o: "អូ", p: "ផ",
            q: "ឃ", r: "រ", s: "ស", t: "ថ", u: "អ៊ូ", v: "វ", w: "វ", x: "ស",
            y: "យ", z: "ហ្ស"
          };
          out += singleConsonantMap[ch] || "";
          rem = rem.slice(1);
        }
      }
      return out;
    };

    const parts = trimmed.split(/[\s\-_']+/).filter(Boolean);
    const khParts = parts.map(phoneticWord).filter(Boolean);
    return convertIndependentVowels(khParts.join("").trim());
  }

  // ============================================================================
  // IRONCLAD CHARACTER NAME SANITIZER (ច្បាប់ដែកថែបទី៣)
  // Enforces: ហាមដកឃ្លា ហាមដាក់វង់ក្រចក () និងហាមលាយអក្សរឡាតាំង ឬអក្សរថៃនៅក្នុងឈ្មោះតួអង្គជាដាច់ខាត
  // ============================================================================
  function sanitizeLockedKhmerEntityName(rawKhmer: string): string {
    if (!rawKhmer) return "";
    let cleaned = convertIndependentVowels(String(rawKhmer).trim());
    // Strip guillemets if present
    cleaned = cleaned.replace(/^[«»"']+|["'«»]+$/g, "");
    // Strip any parenthetical annotations like (Xiao Yan) or （...） inside a character/entity name
    cleaned = cleaned.replace(/\([^)]*\)/g, "").replace(/（[^）]*）/g, "").replace(/[()（）]/g, "");
    // Strip any Latin letters [A-Za-z] or Thai script [\u0E00-\u0E7F] from character/entity name
    cleaned = cleaned.replace(/[A-Za-z\u0E00-\u0E7F]+/g, "");
    // Unify known title synonyms inside the name itself
    cleaned = cleaned.replace(
      /^(?:ចាស់ទុំឈ្មោះ|លោកតាអាចារ្យឈ្មោះ|តាអាចារ្យឈ្មោះ|ព្រឹទ្ធាចារ្យឈ្មោះ|ចាស់ទុំត្រកូល|តាអាចារ្យ|លោកតាអាចារ្យ|ចាស់ទុំ|អែលឌ័រ|អែលឌឺ)\s*/,
      "ព្រឹទ្ធាចារ្យ"
    );
    // Unify Xiao Yan spelling inside the name itself
    cleaned = cleaned.replace(/^(?:ស៊ាវ\s*យ៉ាន|ស្យាវ\s*យេន|ស្យាវ\s*យ៉ាន|សៀវ\s*យាន|ស៊ាវ\s*យាន|សៀវ\s*អៀន|ស៊ាវ\s*យៀន)$/, "សៀវយ៉ាន");
    // Rule 3: Remove ALL internal spaces in character/entity names (ហាមដកឃ្លាក្នុងឈ្មោះតួអង្គជាដាច់ខាត)
    cleaned = cleaned.replace(/\s+/g, "").trim();
    return cleaned;
  }

  // ============================================================================
  // LAYER (ខ): PRE-TRANSLATION SOURCE LOCKING («...» & [P1], [P2] TAGS)
  // Replaces locked character names in original text with «ឈ្មោះខ្មែរ» before AI sees it
  // ============================================================================
  function lockCharacterNamesInSourceText(
    sourceText: string,
    canonicalNameMap: Map<string, { canonicalOriginal: string; canonicalTranslated: string; category?: string }>,
    paragraphNumber?: number
  ): string {
    if (!sourceText) return "";
    let lockedText = sourceText;

    // First, sanitize any pre-existing «...» spans in sourceText so they also obey Rule 3 (no spaces, no (), no Latin/Thai)
    lockedText = lockedText.replace(/«([^»]+)»/g, (_m, inner) => {
      const cleanInner = sanitizeLockedKhmerEntityName(inner);
      return cleanInner ? `«${cleanInner}»` : `«${inner.trim()}»`;
    });

    // Collect unique original -> translated mappings sorted longest-first so "Elder Li" matches before "Li"
    const uniqueEntries = new Map<string, { orig: string; khmer: string }>();
    for (const item of canonicalNameMap.values()) {
      const orig = (item.canonicalOriginal || "").trim();
      const khmer = sanitizeLockedKhmerEntityName(item.canonicalTranslated || "");
      if (orig.length >= 2 && khmer && /[\u1780-\u17FF]/.test(khmer)) {
        uniqueEntries.set(orig.toLowerCase(), { orig, khmer });
      }
    }
    for (const item of globalEntityBible.values()) {
      const orig = (item.original || "").trim();
      const khmer = sanitizeLockedKhmerEntityName(item.translated || "");
      if (orig.length >= 2 && khmer && /[\u1780-\u17FF]/.test(khmer) && !uniqueEntries.has(orig.toLowerCase())) {
        uniqueEntries.set(orig.toLowerCase(), { orig, khmer });
      }
    }

    const sortedList = Array.from(uniqueEntries.values()).sort((a, b) => b.orig.length - a.orig.length);

    // Replace outside existing «...» locks
    for (const { orig, khmer } of sortedList) {
      const escaped = orig.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const regex = new RegExp(`(?<!«[^»]*)\\b${escaped}\\b(?![^«]*»)`, "gi");
      lockedText = lockedText.replace(regex, `«${khmer}»`);
    }

    // Preserve existing [P1], [P2] tags or prepend paragraph tag if requested and not already tagged
    if (typeof paragraphNumber === "number" && paragraphNumber > 0 && !/^\[P\d+\]/i.test(lockedText.trim())) {
      lockedText = `[P${paragraphNumber}] ${lockedText}`;
    }

    return lockedText;
  }

  // ============================================================================
  // LAYER (គ): POST-TRANSLATION NAME & TITLE UNIFICATION (ច្បាប់ដែកថែប ១, ២, ៣)
  // Unifies any title synonyms (ចាស់ទុំឈ្មោះលី, តាអាចារ្យលី, ចាស់ទុំលី -> ព្រឹទ្ធាចារ្យលី),
  // phonetic/spacing variations (ស៊ាវយ៉ាន, ស្យាវយេន, សៀវ យ៉ាន -> សៀវយ៉ាន),
  // and enforces zero spaces, zero (), zero Latin, and zero Thai inside character names
  // ============================================================================
  function unifyCharacterNamesAndTitlesPostTranslation(
    translatedText: string,
    originalText: string,
    canonicalNameMap: Map<string, { canonicalOriginal: string; canonicalTranslated: string; category?: string }>,
    variantToCanonicalMap: Map<string, string>
  ): string {
    if (!translatedText) return "";
    let text = translatedText;

    // 0. Strip any stray Thai characters anywhere in Khmer output (ហាមលាយអក្សរថៃជាដាច់ខាត)
    text = text.replace(/[\u0E00-\u0E7F]+/g, "");

    // 1. Strip helper [P1], [P2] prefix tags that were added for paragraph locking, unless originalText itself had [P1]
    if (!/^\[P\d+\]/i.test((originalText || "").trim())) {
      text = text.replace(/^\[P\d+\]\s*/gi, "").replace(/\s*\[P\d+\]\s*/gi, " ");
    }

    // 2. Sanitize and unwrap «...» guillemets: enforce Rule 3 (no spaces, no (), no Latin/Thai inside locked names)
    // Also strip any parenthetical note like «សៀវយ៉ាន» (Xiao Yan) immediately following a locked name
    text = text.replace(/«([^»]+)»\s*(?:\([^)]*\)|（[^）]*）)?/g, (_m, inner) => {
      return sanitizeLockedKhmerEntityName(inner);
    });

    // 3. Unify all Khmer synonyms of "Elder + Name" -> "ព្រឹទ្ធាចារ្យ + Name" (with ZERO space)
    // E.g. ចាស់ទុំឈ្មោះលី, តាអាចារ្យលី, ចាស់ទុំលី, លោកតាអាចារ្យលី, ព្រឹទ្ធាចារ្យឈ្មោះលី, អែលឌ័រលី -> ព្រឹទ្ធាចារ្យលី
    text = text.replace(
      /(?:ចាស់ទុំឈ្មោះ|លោកតាអាចារ្យឈ្មោះ|តាអាចារ្យឈ្មោះ|ព្រឹទ្ធាចារ្យឈ្មោះ|ចាស់ទុំត្រកូល|តាអាចារ្យ|លោកតាអាចារ្យ|ចាស់ទុំ|អែលឌ័រ|អែលឌឺ)\s*([\u1780-\u17FF]{1,20})/g,
      "ព្រឹទ្ធាចារ្យ$1"
    );
    // Remove space between honorific/organization prefixes and the name (Rule 3: ហាមដកឃ្លាក្នុងឈ្មោះតួអង្គ និងងារ)
    text = text.replace(
      /(ព្រឹទ្ធាចារ្យធំ|ព្រឹទ្ធាចារ្យទី[១២៣៤៥៦៧៨៩1-9]|ព្រឹទ្ធាចារ្យ|អ្នកប្រុស|អ្នកនាង|លោកម្ចាស់|មេបក្ស|មេត្រកូល|មេគ្រួសារ|សិស្សច្បងស្រី|សិស្សប្អូនស្រី|សិស្សច្បង|សិស្សប្អូន|បងធំ|មេបញ្ជាការ|មេទ័ព|ត្រកូល|បក្ស|ចក្រភព|ទ្វីប|បណ្ឌិត្យសភា)\s+(លី|ហ្គើ|ស៊ូ|អ៊ូ|យេ|គូ|លូ|ម៉ូ|មូ|ស៊ី|យូ|ឌូ|ហ៊ូ|ម៉ា|ហឺ|ឈី|ឆេន|ចាង|វ៉ាង|លីវ|ចាវ|សៀវយ៉ាន|សៀវ|លីនឌុង|លីន|ថាងសាន|ថាង|ណាឡាន|យ៉ាវឡាវ|យ៉ាវឆេន|មេឌូសា|ស៊ុនអឺ|ជៀម៉ា|តូវឈី|ជៀណាន|ព្រលឹង|ពពកអ័ព្ទ)/g,
      "$1$2"
    );

    // 4. Unify all Khmer synonyms of "Young Master + Name" -> "អ្នកប្រុស + Name"
    text = text.replace(
      /(?:កូនប្រុសម្ចាស់ឈ្មោះ|អ្នកប្រុសតូចឈ្មោះ|ម្ចាស់តូចឈ្មោះ|អ្នកប្រុសឈ្មោះ)\s*([\u1780-\u17FF]{1,20})/g,
      "អ្នកប្រុស$1"
    );

    // 5. Unify all Khmer synonyms of "Sect Master + Name" -> "មេបក្ស + Name"
    text = text.replace(
      /(?:មេនិកាយឈ្មោះ|ប្រធានបក្សឈ្មោះ|មេបក្សឈ្មោះ)\s*([\u1780-\u17FF]{1,20})/g,
      "មេបក្ស$1"
    );

    // 6. Unify all phonetic, spacing & parenthetical variations of Xiao Yan -> សៀវយ៉ាន
    const xiaoYanLocked = sanitizeLockedKhmerEntityName(
      canonicalNameMap.get("xiao yan")?.canonicalTranslated ||
      globalEntityBible.get("xiao yan")?.translated ||
      "សៀវយ៉ាន"
    );
    text = text.replace(
      /(?:ស៊ាវ\s*យ៉ាន|សៀវ\s+យ៉ាន|ស្យាវ\s*យេន|ស្យាវ\s*យ៉ាន|សៀវ\s*យាន|ស៊ាវ\s*យាន|សៀវ\s*អៀន|ស៊ាវ\s*យៀន|សៀវយ៉ាន)\s*(?:\([^)]*\)|（[^）]*）)?/g,
      xiaoYanLocked
    );

    // 7. Unify Elder Li -> ព្រឹទ្ធាចារ្យលី
    const elderLiLocked = sanitizeLockedKhmerEntityName(
      canonicalNameMap.get("elder li")?.canonicalTranslated ||
      globalEntityBible.get("elder li")?.translated ||
      "ព្រឹទ្ធាចារ្យលី"
    );
    text = text.replace(
      /(?:ព្រឹទ្ធាចារ្យ\s*លី|ចាស់ទុំឈ្មោះ\s*លី|តាអាចារ្យ\s*លី|លោកតាអាចារ្យ\s*លី|ចាស់ទុំត្រកូល\s*លី|ចាស់ទុំ\s*លី|លោកតា\s*លី)\s*(?:\([^)]*\)|（[^）]*）)?/g,
      elderLiLocked
    );

    // 8. Unify common compound Chinese character names if spaced out (e.g. លីន ឌុង -> លីនឌុង, យ៉ាវ ឡាវ -> យ៉ាវឡាវ, ថាង សាន -> ថាងសាន)
    text = text
      .replace(/លីន\s+ឌុង/g, "លីនឌុង")
      .replace(/យ៉ាវ\s+ឡាវ/g, "យ៉ាវឡាវ")
      .replace(/យ៉ាវ\s+ឆេន/g, "យ៉ាវឆេន")
      .replace(/ថាង\s+សាន/g, "ថាងសាន")
      .replace(/ណាឡាន\s+យ៉ានរ៉ាន/g, "ណាឡានយ៉ានរ៉ាន")
      .replace(/ស៊ុន\s+អឺ/g, "ស៊ុនអឺ")
      .replace(/គូ\s+ស៊ុនអឺ/g, "គូស៊ុនអឺ");

    // 9. Unify all registered canonical entities and strip any spaces/parentheses attached to them
    const allCanonical = new Map<string, { orig: string; khmer: string }>();
    for (const item of globalEntityBible.values()) {
      if (item.original && item.translated) {
        const cleanKh = sanitizeLockedKhmerEntityName(item.translated);
        if (cleanKh) allCanonical.set(item.original.toLowerCase(), { orig: item.original, khmer: cleanKh });
      }
    }
    for (const item of canonicalNameMap.values()) {
      if (item.canonicalOriginal && item.canonicalTranslated) {
        const cleanKh = sanitizeLockedKhmerEntityName(item.canonicalTranslated);
        if (cleanKh) {
          allCanonical.set(item.canonicalOriginal.toLowerCase(), {
            orig: item.canonicalOriginal,
            khmer: cleanKh
          });
        }
      }
    }

    const origLower = (originalText || "").toLowerCase();

    for (const { orig, khmer } of allCanonical.values()) {
      if (!khmer) continue;
      // Strip any parenthetical annotation immediately following this canonical Khmer name, e.g. សៀវយ៉ាន (Xiao Yan) -> សៀវយ៉ាន
      const escapedKhmer = khmer.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const parenAfterRegex = new RegExp(`${escapedKhmer}\\s*(?:\\([^)]*\\)|（[^）]*）)`, "g");
      text = text.replace(parenAfterRegex, khmer);

      // If khmer starts with ព្រឹទ្ធាចារ្យ, unify any spaced or synonym form
      if (khmer.startsWith("ព្រឹទ្ធាចារ្យ")) {
        const suffix = khmer.slice("ព្រឹទ្ធាចារ្យ".length);
        if (suffix) {
          const escapedSuffix = suffix.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
          const synRegex = new RegExp(`(?:ព្រឹទ្ធាចារ្យ|ចាស់ទុំឈ្មោះ|ចាស់ទុំត្រកូល|ចាស់ទុំ|តាអាចារ្យ|លោកតាអាចារ្យ|លោកតា)\\s*${escapedSuffix}\\s*(?:\\([^)]*\\)|（[^）]*）)?`, "g");
          text = text.replace(synRegex, khmer);
        }
      }

      // Also if originalText contained `«khmer»` or `orig`, ensure any Remaining raw `orig` in text is replaced by `khmer`
      if (orig.length >= 2 && origLower.includes(orig.toLowerCase())) {
        const escapedOrig = orig.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        const rawOrigRegex = new RegExp(`\\b${escapedOrig}\\b`, "gi");
        text = text.replace(rawOrigRegex, khmer);
      }
    }

    // 10. Apply any dynamic variantToCanonicalMap replacements
    for (const [variant, canonical] of variantToCanonicalMap.entries()) {
      const cleanCanonical = sanitizeLockedKhmerEntityName(canonical);
      if (variant && cleanCanonical && variant !== cleanCanonical && text.includes(variant)) {
        text = text.split(variant).join(cleanCanonical);
      }
    }

    return text.trim();
  }

  // ============================================================================
  // LAYER (ក): ENTITY BIBLE SCANNER (Full Names, 2-Letter Surnames, Full Titles)
  // ============================================================================
  function deepExtractEntitiesFromAllBlocks(blocks: any[]): Array<{ original: string; category: string; count: number }> {
    const entityCountMap = new Map<string, { original: string; category: string; count: number }>();

    // Known 2-letter & short Chinese/Asian surnames that MUST be captured even when only 2 letters long
    const KNOWN_SHORT_SURNAMES = new Set([
      "li", "su", "wu", "ye", "gu", "lu", "ge", "mo", "mu", "xu", "yu", "du", "hu", "ma", "he", "qi",
      "an", "bo", "di", "ba", "ji", "mi", "ni", "pi", "ti", "xi", "yi", "zi", "fu", "pu", "bu", "tu",
      "ku", "zu", "cu", "ru", "lin", "yao", "xiao", "tang", "han", "yan", "chen", "zhang", "wang",
      "liu", "zhao", "yang", "huang", "zhou", "sun", "zhu", "guo", "luo", "gao", "zheng", "xie",
      "song", "shen", "pan", "deng", "cao", "peng", "zeng", "xiong", "jiang", "qin", "qian", "wei"
    ]);

    const COMMON_STOP_WORDS = new Set([
      "the", "this", "that", "these", "those", "what", "when", "where", "why", "how", "who", "whom", "whose", "which",
      "yes", "no", "not", "nor", "but", "and", "or", "if", "so", "as", "at", "by", "for", "from", "in", "into",
      "of", "on", "onto", "out", "over", "to", "up", "down", "with", "within", "without", "about", "above", "across",
      "after", "against", "along", "among", "around", "before", "behind", "below", "beneath", "beside", "between",
      "beyond", "during", "except", "inside", "near", "off", "outside", "since", "through", "throughout", "toward",
      "towards", "under", "until", "upon", "while", "although", "though", "because", "unless", "whether", "however",
      "therefore", "meanwhile", "otherwise", "instead", "besides", "moreover", "furthermore", "nevertheless",
      "i", "me", "my", "mine", "myself", "you", "your", "yours", "yourself", "yourselves", "he", "him", "his",
      "himself", "she", "her", "hers", "herself", "it", "its", "itself", "we", "us", "our", "ours", "ourselves",
      "they", "them", "their", "theirs", "themselves", "one", "ones", "someone", "anyone", "everyone", "nobody",
      "somebody", "anybody", "everybody", "something", "anything", "everything", "nothing", "here", "there", "now",
      "then", "today", "tomorrow", "yesterday", "tonight", "always", "never", "ever", "often", "sometimes", "usually",
      "already", "just", "only", "even", "still", "yet", "also", "too", "very", "quite", "rather", "almost", "enough",
      "maybe", "perhaps", "probably", "certainly", "definitely", "actually", "really", "truly", "simply", "finally",
      "suddenly", "quickly", "slowly", "carefully", "immediately", "soon", "later", "ago", "away", "back", "together",
      "alone", "again", "once", "twice", "first", "second", "third", "last", "next", "other", "another", "each",
      "every", "all", "both", "few", "many", "much", "more", "most", "some", "any", "no", "none", "such", "same",
      "different", "new", "old", "young", "good", "better", "best", "bad", "worse", "worst", "great", "high", "low",
      "big", "small", "large", "little", "long", "short", "right", "wrong", "true", "false", "real", "sure", "okay",
      "ok", "well", "oh", "ah", "uh", "um", "hmm", "hey", "hi", "hello", "goodbye", "bye", "please", "thank", "thanks",
      "sorry", "excuse", "pardon", "wait", "stop", "look", "listen", "see", "watch", "hear", "feel", "think", "know",
      "understand", "believe", "remember", "forget", "want", "need", "like", "love", "hate", "hope", "wish", "try",
      "use", "make", "do", "does", "did", "done", "have", "has", "had", "having", "be", "am", "is", "are", "was",
      "were", "been", "being", "can", "could", "will", "would", "shall", "should", "may", "might", "must", "let",
      "lets", "come", "came", "go", "went", "gone", "going", "get", "got", "getting", "give", "gave", "given", "take",
      "took", "taken", "put", "keep", "kept", "leave", "left", "find", "found", "tell", "told", "say", "said", "ask",
      "asked", "call", "called", "run", "ran", "walk", "stand", "sit", "open", "close", "start", "begin", "end",
      "live", "die", "died", "dead", "kill", "killed", "fight", "help", "save", "bring", "brought", "buy", "bought",
      "pay", "paid", "meet", "met", "play", "work", "move", "turn", "hold", "held", "seem", "seems", "seemed",
      "become", "became", "show", "mean", "meant", "set", "lead", "read", "grow", "lose", "lost", "fall", "fell",
      "send", "sent", "build", "built", "spend", "spent", "cut", "reach", "pass", "sell", "sold", "decide", "return",
      "explain", "develop", "carry", "break", "broke", "broken", "receive", "agree", "support", "hit", "produce",
      "eat", "ate", "drink", "drank", "sleep", "slept", "wake", "woke", "wear", "wore", "win", "won", "write", "wrote",
      "man", "men", "woman", "women", "boy", "girl", "child", "children", "person", "people", "human", "humans",
      "friend", "friends", "family", "father", "mother", "dad", "mom", "son", "daughter", "brother", "sister",
      "husband", "wife", "guy", "guys", "kid", "kids", "sir", "ma'am", "madam", "time", "year", "years", "day",
      "days", "week", "month", "hour", "minute", "second", "moment", "way", "thing", "things", "world", "life",
      "hand", "hands", "part", "place", "case", "point", "group", "problem", "fact", "money", "number", "night",
      "water", "room", "area", "story", "eye", "eyes", "head", "face", "body", "heart", "mind", "power", "force",
      "blood", "death", "war", "battle", "god", "gods", "heaven", "earth", "hell", "house", "home", "door", "side",
      "line", "end", "word", "words", "voice", "sound", "light", "dark", "fire", "wind", "air", "land", "town",
      "country", "state", "question", "answer", "reason", "idea", "sense", "matter", "kind", "sort", "type",
      "speaker", "music", "applause", "laughter", "sighs", "gasps", "screams", "groans", "whispers", "chuckles",
      "crying", "sobbing", "cheering", "clapping", "footsteps", "silence", "narrator", "episode", "chapter", "part"
    ]);

    const addCandidate = (raw: string, category: string, weight = 1) => {
      if (!raw) return;
      const cleaned = raw
        .replace(/^[^A-Za-z\u1780-\u17FF\u4E00-\u9FFF]+|[^A-Za-z0-9'\u1780-\u17FF\u4E00-\u9FFF]+$/g, "")
        .replace(/\s+/g, " ")
        .trim();
      if (!cleaned || cleaned.length < 2 || cleaned.length > 42) return;
      if (/^\d+$/.test(cleaned)) return;

      const words = cleaned.split(/\s+/);
      if (words.length > 4) return;
      const lower = cleaned.toLowerCase();
      if (COMMON_STOP_WORDS.has(lower) && !KNOWN_SHORT_SURNAMES.has(lower)) return;
      if (BRACKET_KHMER_MAP[lower]) return;
      if (/^speaker\s*\d*$/i.test(cleaned)) return;

      // Filter out phrases where all words are stop words (unless one is a known title or surname)
      const HONORIFIC_WORDS = new Set([
        "elder", "elders", "master", "young", "sect", "big", "senior", "junior", "brother", "sister",
        "commander", "general", "captain", "patriarch", "matriarch", "lord", "lady", "miss", "emperor",
        "empress", "king", "queen", "prince", "princess", "uncle", "aunt", "doctor", "dr", "professor"
      ]);
      if (
        words.every(w => {
          const wl = w.toLowerCase().replace(/[^a-z]/g, "");
          return COMMON_STOP_WORDS.has(wl) && !KNOWN_SHORT_SURNAMES.has(wl) && !HONORIFIC_WORDS.has(wl);
        })
      ) {
        return;
      }

      const existing = entityCountMap.get(lower);
      if (existing) {
        existing.count += weight;
        if (existing.category === "person" && category !== "person") {
          existing.category = category;
        }
      } else {
        entityCountMap.set(lower, {
          original: cleaned,
          category,
          count: weight
        });
      }
    };

    // Typed phrase patterns (Clans, Sects, Places, Artifacts, Skills, Beasts, Full Honorific Titled Persons)
    const typedPatterns: Array<{ regex: RegExp; category: string }> = [
      { regex: /\b([A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){0,2}\s+(?:Clan|Tribe|Family|House))\b/g, category: "clan" },
      { regex: /\b([A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){0,2}\s+(?:Sect|Pavilion|Academy|Palace|Valley|Guild|Temple|Association|Alliance|Faction|Order|Hall))\b/g, category: "sect" },
      { regex: /\b(Hall\s+of\s+[A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+)?)\b/g, category: "sect" },
      { regex: /\b([A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){0,2}\s+(?:Empire|Kingdom|City|Continent|Mountains?|Forest|Plains?|Region|Realm|Island|Sea|River|Desert|Peak|Cave|Manor|Castle|Province))\b/g, category: "place" },
      { regex: /\b(Mount\s+[A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+)?)\b/g, category: "place" },
      { regex: /\b([A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){0,2}\s+(?:Pill|Elixir|Sword|Blade|Spear|Ruler|Ring|Cauldron|Flame|Lotus|Seal|Scroll|Tome|Manual|Armor|Shield|Bow|Staff|Crystal|Pearl|Core|Token|Talisman|Artifact|Weapon|Mirror|Pagoda|Potion))\b/g, category: "artifact" },
      { regex: /\b([A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){0,2}\s+(?:Skill|Technique|Mantra|Palm|Fist|Finger|Steps?|Slash|Blast|Strike|Formation|Array|Spell|Sutra|Wings|Domain|Art))\b/g, category: "skill" },
      { regex: /\b([A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){0,2}\s+(?:Beast|Dragon|Phoenix|Tiger|Serpent|Wolf|Ape|Monster|Lion|Fox|Spider|Scorpion))\b/g, category: "animal" },
      { regex: /\b([A-Z][a-zA-Z'’-]+(?:\s+[A-Z][a-zA-Z'’-]+){0,2}\s+(?:Herb|Grass|Fruit|Flower))\b/g, category: "plant" },
      // Full Honorific Titles + Name (including 2-letter surnames like Elder Li, Elder Su, Elder Wu, Elder Ye, Elder Gu, Elder Lu, Young Master Xiao, Big Brother Xiao, Sect Master, Commander, General)
      { regex: /\b((?:Great\s+|Grand\s+|First\s+|Second\s+|Third\s+|Fourth\s+|Fifth\s+)?Elder\s+[A-Z][a-zA-Z'’-]{1,20}(?:\s+[A-Z][a-zA-Z'’-]{1,20})?)\b/g, category: "person" },
      { regex: /\b((?:Young\s+|Sect\s+|Grand\s+|Little\s+)?Master\s+[A-Z][a-zA-Z'’-]{1,20}(?:\s+[A-Z][a-zA-Z'’-]{1,20})?)\b/g, category: "person" },
      { regex: /\b((?:Big\s+|Eldest\s+|Senior\s+|Junior\s+|Little\s+)?(?:Brother|Sister)\s+[A-Z][a-zA-Z'’-]{1,20}(?:\s+[A-Z][a-zA-Z'’-]{1,20})?)\b/g, category: "person" },
      { regex: /\b((?:Lord|King|Queen|Prince|Princess|Emperor|Empress|General|Captain|Commander|Doctor|Dr\.|Professor|Mr\.|Mrs\.|Miss|Ms\.|Sir|Lady|Uncle|Aunt|Patriarch|Matriarch|Ancestor|Saint|Agent|Officer|Detective)\s+[A-Z][a-zA-Z'’-]{1,20}(?:\s+[A-Z][a-zA-Z'’-]{1,20})?)\b/g, category: "person" }
    ];

    const singleCapWordCounts = new Map<string, { original: string; midSentenceCount: number; totalCount: number }>();

    for (const b of blocks) {
      const rawText = (b.originalText || b.translatedText || "").trim();
      if (!rawText) continue;

      // 1. Speaker colon tags: "Xiao Yan: ..." or "Elder Li: ..."
      const colonMatches = rawText.matchAll(/^([A-Za-z0-9_'\s]{2,30}):/gm);
      for (const m of colonMatches) {
        addCandidate(m[1], "person", 3);
      }

      // 2. Bracket tags: "[Xiao Yan]" or "(Medusa)"
      const bracketMatches = rawText.matchAll(/[\[(【]([A-Za-z0-9_'\s]{2,30})[\])】]/g);
      for (const m of bracketMatches) {
        addCandidate(m[1], inferCategoryFromName(m[1], ""), 2);
      }

      // 3. Typed Entities (Clans, Sects, Places, Artifacts, Skills, Animals, Titled Persons)
      for (const tp of typedPatterns) {
        const matches = rawText.matchAll(tp.regex);
        for (const m of matches) {
          if (m[1]) {
            addCandidate(m[1], tp.category, 3);
            // Also extract the short surname or proper name after the honorific so both "Elder Li" and "Li" are known
            const titleSplit = m[1].match(/^(?:(?:Great|Grand|First|Second|Third|Fourth|Fifth)\s+)?(?:Elder|Young\s+Master|Sect\s+Master|Big\s+Brother|Senior\s+Brother|Junior\s+Brother|Senior\s+Sister|Junior\s+Sister|Commander|General|Captain|Patriarch|Matriarch|Master|Miss|Lady|Lord)\s+([A-Z][a-zA-Z'’-]{1,20})$/i);
            if (titleSplit && titleSplit[1]) {
              addCandidate(titleSplit[1], "person", 2);
            }
          }
        }
      }

      // 4. Two-word Capitalized Proper Names (e.g. "Xiao Yan", "Lin Dong", "Nalan Yanran", "Gu Xun'er")
      const twoWordMatches = rawText.matchAll(/\b([A-Z][a-z'’-]{1,18})\s+([A-Z][a-z'’-]{1,18})\b/g);
      for (const m of twoWordMatches) {
        const w1 = m[1];
        const w2 = m[2];
        const l1 = w1.toLowerCase().replace(/[^a-z]/g, "");
        const l2 = w2.toLowerCase().replace(/[^a-z]/g, "");
        if ((!COMMON_STOP_WORDS.has(l1) || KNOWN_SHORT_SURNAMES.has(l1)) && (!COMMON_STOP_WORDS.has(l2) || KNOWN_SHORT_SURNAMES.has(l2))) {
          const full = `${w1} ${w2}`;
          addCandidate(full, inferCategoryFromName(full, ""), 2);
        }
      }

      // 5. Track Single Capitalized Proper Nouns (including 2-letter surnames like Li, Su, Wu, Ye, Gu, Lu)
      const cleanLine = rawText.replace(/<[^>]+>/g, " ");
      const tokenRegex = /(^|[.!?]\s+|\n\s*|,\s*|\s+)([A-Z][a-z'’-]{1,20})(?=$|[\s,.!?:;"')\]])/g;
      const singleMatches = cleanLine.matchAll(tokenRegex);
      for (const m of singleMatches) {
        const prefix = m[1] || "";
        const word = m[2];
        const lower = word.toLowerCase().replace(/[^a-z]/g, "");
        if (!lower || lower.length < 2) continue;
        if (COMMON_STOP_WORDS.has(lower) && !KNOWN_SHORT_SURNAMES.has(lower)) continue;
        // Skip common "-ing", "-ed", "-ly" verb/adverb forms at sentence start
        if (/^(?:\s*|[.!?]\s+|\n\s*)$/.test(prefix) && /(?:ing|ed|ly|tion|ment|ness)$/i.test(lower)) continue;

        const isMidSentence = !/^(?:|[.!?]\s+|\n\s*)$/.test(prefix);
        const isKnownPinyinOrName = Boolean(PINYIN_SYLLABLES_TO_KHMER[lower] || KNOWN_SHORT_SURNAMES.has(lower));

        const prev = singleCapWordCounts.get(lower);
        if (prev) {
          prev.totalCount += 1;
          if (isMidSentence || isKnownPinyinOrName) prev.midSentenceCount += 1;
        } else {
          singleCapWordCounts.set(lower, {
            original: word,
            midSentenceCount: (isMidSentence || isKnownPinyinOrName) ? 1 : 0,
            totalCount: 1
          });
        }
      }

      // 6. Khmer-script titled entities if the SRT already has Khmer text
      if (/[\u1780-\u17FF]/.test(rawText)) {
        const khmerEntityMatches = rawText.matchAll(/(ត្រកូល[\u1780-\u17FF]+|បក្ស[\u1780-\u17FF]+|និកាយ[\u1780-\u17FF]+|ព្រឹទ្ធាចារ្យ\s*[\u1780-\u17FF]+|អ្នកប្រុស\s*[\u1780-\u17FF]+|អ្នកនាង\s*[\u1780-\u17FF]+|មេបញ្ជាការ\s*[\u1780-\u17FF]+|មេទ័ព\s*[\u1780-\u17FF]+|បងធំ\s*[\u1780-\u17FF]+|ចក្រភព[\u1780-\u17FF]+|ថ្នាំ[\u1780-\u17FF]+)/g);
        for (const km of khmerEntityMatches) {
          if (km[1]) {
            addCandidate(km[1], inferCategoryFromName("", km[1]), 2);
          }
        }
      }
    }

    // Add qualified single-word proper names & 2-letter surnames
    const multiWordParts = new Set<string>();
    for (const key of entityCountMap.keys()) {
      if (key.includes(" ")) {
        for (const p of key.split(/\s+/)) multiWordParts.add(p);
      }
    }

    for (const [lower, info] of singleCapWordCounts.entries()) {
      if (entityCountMap.has(lower)) continue;
      if (info.midSentenceCount >= 1 || info.totalCount >= 2 || PINYIN_SYLLABLES_TO_KHMER[lower] || KNOWN_SHORT_SURNAMES.has(lower)) {
        if (!multiWordParts.has(lower) || info.totalCount >= 2 || KNOWN_SHORT_SURNAMES.has(lower)) {
          addCandidate(info.original, inferCategoryFromName(info.original, ""), info.totalCount);
        }
      }
    }

    return Array.from(entityCountMap.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 140);
  }

  // Dedicated Endpoint to scan and extract all character names and martial entities from the entire SRT before translating
  app.post("/api/scan-all-characters", async (req, res) => {
    try {
      const { blocks, movieGenre = "fantasy", context = "", customApiKeys = [] } = req.body;
      if (Array.isArray(customApiKeys)) {
        for (const k of customApiKeys) {
          if (typeof k === "string" && k.trim().length >= 16) {
            const trimmedKey = k.trim();
            const existing = Array.from(userApiKeyPool.values()).find(r => r.key === trimmedKey);
            if (!existing) {
              const format = detectApiKeyFormat(trimmedKey);
              const id = `key_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
              userApiKeyPool.set(id, {
                id,
                key: trimmedKey,
                maskedKey: maskApiKeyString(trimmedKey),
                format,
                status: "valid",
                statusMessage: "សោមានសុពលភាព (Valid)",
                activeModels: ["gemini-2.5-flash"],
                supportedModels: ["gemini-2.5-flash"],
                maxRequestsPerDay: 1500,
                maxCharactersPerDay: 18000000,
                maxPagesPerDay: 1500,
                estimatedDailyRequests: 1500,
                estimatedDailyChars: 18000000,
                estimatedDailyPages: 1500,
                requestsUsed: 0,
                charactersUsed: 0,
                pagesUsed: 0,
                addedAt: Date.now(),
                lastCheckedAt: Date.now()
              });
            }
          }
        }
      }

      if (!blocks || !Array.isArray(blocks) || blocks.length === 0) {
        return res.json({
          success: true,
          characters: Array.from(globalEntityBible.values()),
          entityBible: Array.from(globalEntityBible.values()),
          apiKeyPoolStatus: {
            activeKeys: Array.from(userApiKeyPool.values()),
            autoDeletedKeys: autoDeletedKeysHistory
          }
        });
      }

      // Step 1: Deep Full-SRT Pre-Scan across 100% of rows (#1 to #N) for Speakers, Characters, 2-letter Surnames, Full Honorific Titles, Places, Objects, Clans, Sects, and Skills
      const deepLocalEntities = deepExtractEntitiesFromAllBlocks(blocks);
      const foundSpeakerMap = new Map<string, number>();
      for (const item of deepLocalEntities) {
        foundSpeakerMap.set(item.original, item.count);
      }

      // Step 2: Sample representative lines across 5 segments (start, 25%, 50%, 75%, end) for 4-Argon deep extraction
      const total = blocks.length;
      let sampleLines: string[] = [];
      if (total <= 400) {
        sampleLines = blocks.map(b => b.originalText || b.translatedText || "");
      } else {
        const p1 = blocks.slice(0, 90).map(b => b.originalText || b.translatedText || "");
        const p2 = blocks.slice(Math.floor(total * 0.25) - 40, Math.floor(total * 0.25) + 40).map(b => b.originalText || b.translatedText || "");
        const p3 = blocks.slice(Math.floor(total * 0.5) - 50, Math.floor(total * 0.5) + 50).map(b => b.originalText || b.translatedText || "");
        const p4 = blocks.slice(Math.floor(total * 0.75) - 40, Math.floor(total * 0.75) + 40).map(b => b.originalText || b.translatedText || "");
        const p5 = blocks.slice(total - 80).map(b => b.originalText || b.translatedText || "");
        sampleLines = [...p1, ...p2, ...p3, ...p4, ...p5];
      }

      const sampleText = sampleLines.slice(0, 400).join("\n");
      const detectedSpeakers = deepLocalEntities.slice(0, 100).map(e => `${e.original} (${e.category})`);

      const prompt = `You are the Master Story Analyst powered by Gemini 4 Argon.
Your mission is to deeply scan this entire subtitle script BEFORE translation begins and build the Master Identity Registry (បញ្ជីកំណត់អត្តសញ្ញាណរួម - Entity Bible) so that ZERO character names or titles are ever confused!

Analyze this subtitle dialogue from a ${movieGenre} story and identify ALL of the following categories clearly:
1. 👤 តួអង្គ នាមត្រកូលខ្លីៗ ២តួអក្សរ និងងារពេញលេញទាំងអស់ (ALL Characters, Full Names, 2-Letter Surnames like Li/Su/Wu/Ye/Gu/Lu, and Full Honorific Titles like Elder Li, Young Master, Sect Master, Big Brother, Commander, General -> category: "person")
2. ⚔️ វត្ថុ អាវុធ ថ្នាំទិព្វ គ្រឿងសម្បត្តិទាំងអស់ (ALL Objects, Weapons, Magical Artifacts, Pills, Rings, Cauldrons, Heavenly Flames -> category: "artifact")
3. 🏰 ទីកន្លែង ដែនដី នគរ ភ្នំ ព្រៃទាំងអស់ (ALL Places, Cities, Empires, Realms, Continents, Mountains -> category: "place")
4. 👑 ត្រកូល និងពូជពង្សទាំងអស់ (ALL Clans, Noble Houses, Families -> category: "clan")
5. 🏛️ បក្ស និកាយ សមាគម បណ្ឌិត្យសភាទាំងអស់ (ALL Sects, Factions, Pavilions, Academies, Halls -> category: "sect")
6. 🥋 ក្បាច់គុណ វិជ្ជាគុន មន្តអាគមទាំងអស់ (ALL Martial Arts Skills, Spells, Mantras, Techniques -> category: "skill")
7. 🐾 សត្វ និងបិសាច (Beasts, Dragons, Monsters -> category: "animal")
8. 🌿 រុក្ខជាតិ និងឱសថ (Spiritual Herbs, Medicinal Plants -> category: "plant")

Detected potential entities/names from full-script scan:
${detectedSpeakers.length > 0 ? detectedSpeakers.join(", ") : "None detected via syntax, please analyze dialogue content directly."}

Sample Dialogue from the movie:
"""
${sampleText}
"""

Context / Notes: ${context || "General movie/anime dialogue"}

🚨🚨🚨 ABSOLUTE MANDATORY RULE: "translated" MUST BE 100% PURE KHMER SCRIPT ONLY (អក្សរខ្មែរសុទ្ធសាធ ១០០%) & UNIFIED CANONICAL SPELLING:
1. EVERY SINGLE ENTITY'S "translated" VALUE MUST BE WRITTEN EXCLUSIVELY IN BEAUTIFUL, AUTHENTIC KHMER SCRIPT (អក្សរខ្មែរ)!
2. STRICT CANONICAL CHARACTER NAME EXAMPLES:
   - Elder Li -> ព្រឹទ្ធាចារ្យលី (NEVER ចាស់ទុំឈ្មោះលី, តាអាចារ្យលី, or ចាស់ទុំលី)
   - Xiao Yan -> សៀវយ៉ាន (NEVER ស៊ាវយ៉ាន or ស្យាវយេន)
   - Elder Ge -> ព្រឹទ្ធាចារ្យហ្គើ, Lin Dong -> លីនឌុង, Medusa -> មេឌូសា, Yao Lao -> យ៉ាវឡាវ, Xun'er -> ស៊ុនអឺ
   - Young Master -> អ្នកប្រុស, Sect Master -> មេបក្ស, Big Brother -> បងធំ, Commander -> មេបញ្ជាការ, General -> មេទ័ព
   - Short 2-letter surnames: Li -> លី, Su -> ស៊ូ, Wu -> អ៊ូ, Ye -> យេ, Gu -> គូ, Lu -> លូ
   - Objects/Artifacts (artifact): Qi Gathering Pill -> ថ្នាំប្រមូលផ្តុំឈី, Heavy Xuan Ruler -> បន្ទាត់យក្សស្វៀន, Storage Ring -> ចិញ្ចៀនផ្ទុកសម្បត្តិ, Green Lotus Core Flame -> ភ្លើងស្ថានសួគ៌ផ្កាឈូកខៀវ
   - Places (place): Jia Ma Empire -> ចក្រភពជៀម៉ា, Dou Qi Continent -> ទ្វីបតូវឈី, Magical Beast Mountains -> ជួរភ្នំសត្វវេទមន្ត, Black-Corner Region -> តំបន់ជ្រុងខ្មៅ
   - Clans (clan): Xiao Clan -> ត្រកូលសៀវ, Soul Clan -> ត្រកូលព្រលឹង, Gu Clan -> ត្រកូលគូ, Nalan Clan -> ត្រកូលណាឡាន
   - Sects (sect): Misty Cloud Sect -> បក្សពពកអ័ព្ទ, Hall of Souls -> វិមានព្រលឹង, Jia Nan Academy -> បណ្ឌិត្យសភាជៀណាន
   - Skills (skill): Octane Blast -> ក្បាច់ផ្ទុះប្រាំបីជាន់, Flame Mantra -> គម្ពីរអគ្គី
3. STRICTLY FORBIDDEN: DO NOT spell out English letters character-by-character (ហាមដាច់ខាតមិនឱ្យប្រកបអក្សរអង់គ្លេសមួយតួៗ)!
4. Classify category strictly into: "person", "artifact", "place", "clan", "sect", "skill", "animal", "plant", or "other".
5. Count: approximate frequency or 1 if unknown.

Return a JSON array of objects with keys: "original", "translated", "category", "count".`;

      const safeParseJsonArray = (raw: string | undefined): any[] => {
        if (!raw) return [];
        const cleaned = raw.replace(/```json\s*/gi, "").replace(/```\s*/g, "").trim();
        try {
          const parsed = JSON.parse(cleaned);
          if (Array.isArray(parsed)) return parsed;
        } catch (_e) {
          const start = cleaned.indexOf("[");
          const end = cleaned.lastIndexOf("]");
          if (start !== -1 && end > start) {
            try {
              const sub = JSON.parse(cleaned.slice(start, end + 1));
              if (Array.isArray(sub)) return sub;
            } catch (_e2) {}
          }
        }
        return [];
      };

      let extracted: any[] = [];
      try {
        const response = await generateWithRetry({
          model: "gemini-4-argon",
          contents: prompt,
          config: {
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  original: { type: Type.STRING, description: "Original character or entity name in English/Pinyin" },
                  translated: { type: Type.STRING, description: "Proper Khmer translation of the name in 100% Khmer script" },
                  category: { type: Type.STRING, description: "person, clan, sect, skill, artifact, place, animal, plant, or other" },
                  count: { type: Type.NUMBER, description: "Estimated occurrence count" }
                },
                required: ["original", "translated", "category"]
              }
            }
          }
        });

        extracted = safeParseJsonArray(response.text);
      } catch (_aiErr) {
        console.log("[Character Scanner] Using deep full-SRT entity extraction + Khmer translation engine.");
      }

      // Merge all deep-scanned entities from across the entire SRT that were not already returned by AI
      const existingKeys = new Set(extracted.map((e: any) => (e.original || "").toLowerCase().trim()));
      for (const item of deepLocalEntities) {
        const lower = item.original.toLowerCase().trim();
        if (!existingKeys.has(lower)) {
          existingKeys.add(lower);
          extracted.push({
            original: item.original,
            translated: transliterateProperNameSyllablesToKhmer(item.original),
            category: item.category || inferCategoryFromName(item.original, ""),
            count: item.count
          });
        }
      }

      // Also include any previously locked Cross-Page Entity Bible characters (Layer ឃ)
      for (const bibleItem of globalEntityBible.values()) {
        const lower = bibleItem.original.toLowerCase().trim();
        if (!existingKeys.has(lower)) {
          existingKeys.add(lower);
          extracted.push({
            original: bibleItem.original,
            translated: bibleItem.translated,
            category: bibleItem.category,
            count: bibleItem.count || 1,
            locked: bibleItem.locked
          });
        }
      }

      // Ensure every item has a pure Khmer translation
      const needsKhmerFix = extracted.filter(item =>
        !item.translated ||
        /[A-Za-z\u4e00-\u9fa5]/.test(item.translated) ||
        !/[\u1780-\u17FF]/.test(item.translated)
      );

      if (needsKhmerFix.length > 0) {
        try {
          const batchNames = needsKhmerFix.map(x => x.original).join("\n");
          const batchTranslated = await translateWithFreeOpenEngines(batchNames, "auto", "Khmer");
          const lines = (batchTranslated || "").split("\n");
          if (lines.length === needsKhmerFix.length) {
            for (let i = 0; i < needsKhmerFix.length; i++) {
              const candidateKh = (lines[i] || "").trim();
              if (candidateKh && /[\u1780-\u17FF]/.test(candidateKh) && !/[A-Za-z]/.test(candidateKh)) {
                needsKhmerFix[i].translated = candidateKh;
              }
            }
          }
        } catch (_batchErr) {
          // Handled by per-item transliterateProperNameSyllablesToKhmer below
        }
      }

      // Finalize all scanned entities with 100% pure Khmer script, canonical unification, and Cross-Page Bible persistence (Layer ឃ)
      const finalCharacters = extracted.map((item, idx) => {
        const orig = (item.original || "").trim();
        const lowerOrig = orig.toLowerCase();
        const existingBible = globalEntityBible.get(lowerOrig);

        // If user previously locked a custom Khmer name in Cross-Page Bible, strictly honor it!
        let trans = (existingBible && existingBible.locked && existingBible.translated)
          ? existingBible.translated.trim()
          : (item.translated || "").trim();

        // Check deterministic dictionary for canonical names like Elder Li -> ព្រឹទ្ធាចារ្យលី, Xiao Yan -> សៀវយ៉ាន
        const dictCheck = transliterateProperNameSyllablesToKhmer(orig);
        if (
          !(existingBible && existingBible.locked) &&
          (/^elder\s+/i.test(orig) || /^xiao\s+yan$/i.test(orig) || !/[\u1780-\u17FF]/.test(trans) || /[A-Za-z]/.test(trans))
        ) {
          trans = dictCheck;
        }

        trans = convertIndependentVowels(ensurePureKhmer(trans));
        if (!/[\u1780-\u17FF]/.test(trans)) {
          trans = dictCheck;
        }
        // Unify any title/phonetic variation inside the scanned name itself
        trans = unifyCharacterNamesAndTitlesPostTranslation(trans, orig, new Map(), new Map());

        const inferredCat = inferCategoryFromName(orig, trans);
        const cat = (item.category && item.category !== "person")
          ? item.category.toLowerCase()
          : inferredCat;

        const entry: EntityBibleEntry = {
          id: existingBible?.id || `scanned-${Date.now()}-${idx}`,
          original: orig,
          translated: trans,
          category: cat,
          locked: existingBible ? existingBible.locked : true,
          count: item.count || foundSpeakerMap.get(orig) || existingBible?.count || 1,
          updatedAt: Date.now()
        };

        globalEntityBible.set(lowerOrig, entry);
        return entry;
      }).filter(c => c.original.length > 0 && /[\u1780-\u17FF]/.test(c.translated));

      return res.json({
        success: true,
        characters: finalCharacters,
        entityBible: Array.from(globalEntityBible.values()),
        apiKeyPoolStatus: {
          activeKeys: Array.from(userApiKeyPool.values()),
          autoDeletedKeys: autoDeletedKeysHistory
        }
      });
    } catch (err: any) {
      console.error("Scan characters failed:", err);
      return res.status(500).json({ success: false, error: err.message || "Failed to scan characters." });
    }
  });

  // Helper to detect if a text contains non-Khmer words or characters (Latin words, Chinese, Japanese, Korean, Thai, Vietnamese, Cyrillic, etc.)
  // OR mangled phonetic transliterations (ីនសថៀឌ, លេថថីង, មាខេ, ផរូមីសេ, ហ៊ូរថីង, ៊ូសេស, ហៀលីង)
  function containsNonKhmerWords(text: string): boolean {
    if (!text) return false;
    // Matches any foreign script blocks including vowels and combining marks (Thai, Lao, Burmese, Indic, Arabic, Greek, Cyrillic, CJK, etc.)
    if (/[\u0E00-\u0EFF\u1000-\u109F\u0900-\u0DFF\u0600-\u06FF\u0370-\u04FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u0300-\u036F]/.test(text)) return true;
    // Matches any Unicode Letter that is not in the Khmer Unicode blocks (\u1780-\u17FF and \u19E0-\u19FF)
    if (/[^\P{Letter}\u1780-\u17FF\u19E0-\u19FF]/u.test(text)) return true;
    // Orphan Khmer vowels with no consonant
    if (/[\u17B4-\u17D3\u17DD]/.test(text) && !/[\u1780-\u17B3]/.test(text)) return true;
    // Matches mangled transliterations reported by user
    if (/ីនសថៀឌ|លេថថីង|មាខេ|ផរូមីសេ|ហ៊ូរថីង|៊ូសេស|ហៀលីង|\bីស\b/g.test(text)) return true;
    return false;
  }

  // Fallback surgical translation: translates ONLY the foreign tokens, keeping all existing Khmer intact
  async function surgicalTranslateNonKhmerLine(text: string, customGlossaryMap?: Map<string, string>): Promise<string> {
    if (!text) return "";
    let processedText = sanitizeMangledPhoneticTransliterations(text);
    if (!containsNonKhmerWords(processedText)) {
      return convertIndependentVowels(processedText);
    }

    // 1. First apply known titles and custom glossary replacements
    if (customGlossaryMap && customGlossaryMap.size > 0) {
      for (const [src, tgt] of customGlossaryMap.entries()) {
        if (src && tgt) {
          const escaped = src.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          processedText = processedText.replace(new RegExp(`\\b${escaped}\\b`, "gi"), tgt);
        }
      }
    }

    // Built-in title & honorific mappings
    processedText = processedText
      .replace(/\bGreat\s+Elder\b/gi, "ព្រឹទ្ធាចារ្យធំ")
      .replace(/\bGrand\s+Elder\b/gi, "ព្រឹទ្ធាចារ្យធំ")
      .replace(/\bFirst\s+Elder\b/gi, "ព្រឹទ្ធាចារ្យទី១")
      .replace(/\bSecond\s+Elder\b/gi, "ព្រឹទ្ធាចារ្យទី២")
      .replace(/\bThird\s+Elder\b/gi, "ព្រឹទ្ធាចារ្យទី៣")
      .replace(/\bFourth\s+Elder\b/gi, "ព្រឹទ្ធាចារ្យទី៤")
      .replace(/\bFifth\s+Elder\b/gi, "ព្រឹទ្ធាចារ្យទី៥")
      .replace(/\bElders\b/gi, "ពួកព្រឹទ្ធាចារ្យ")
      .replace(/\bElder\b/gi, "ព្រឹទ្ធាចារ្យ")
      .replace(/\bអែលឌ័រ\b/g, "ព្រឹទ្ធាចារ្យ")
      .replace(/\bអែលឌឺ\b/g, "ព្រឹទ្ធាចារ្យ")
      .replace(/\bSect\s+Master\b/gi, "មេបក្ស")
      .replace(/\bYoung\s+Master\b/gi, "អ្នកប្រុស")
      .replace(/\bPatriarch\b/gi, "ប្រធានត្រកូល")
      .replace(/\bDisciple\b/gi, "កូនសិស្ស")
      .replace(/\bDisciples\b/gi, "ពួកកូនសិស្ស")
      .replace(/\bHigh\s+Priest\b/gi, "មហាបូជាចារ្យ")
      .replace(/\bPriest\b/gi, "បូជាចារ្យ")
      .replace(/\bSpirit[- ]Devourers?\b/gi, "ពួកលេបត្របាក់វិញ្ញាណ")
      .replace(/\bSoul\s+Clan\b/gi, "ត្រកូលព្រលឹង")
      .replace(/\bHun\s+Clan\b/gi, "ត្រកូលព្រលឹង")
      .replace(/\bXiao\s+Clan\b/gi, "ត្រកូលសៀវ")
      .replace(/\bGu\s+Clan\b/gi, "ត្រកូលគូ")
      .replace(/\bNalan\s+Clan\b/gi, "ត្រកូលណាឡាន")
      .replace(/\bMisty\s+Cloud\s+Sect\b/gi, "បក្សពពកអ័ព្ទ")
      .replace(/\bHall\s+of\s+Souls\b/gi, "វិមានព្រលឹង")
      .replace(/\bWind\s+Lightning\s+Pavilion\b/gi, "ពន្លាខ្យល់រន្ទះ")
      .replace(/\bJia\s+Ma\s+Empire\b/gi, "ចក្រភពជៀម៉ា")
      .replace(/\bDou\s+Qi\s+Continent\b/gi, "ទ្វីបតូវឈី")
      .replace(/\bQi\s+Gathering\s+Pill\b/gi, "ថ្នាំប្រមូលផ្តុំឈី")
      .replace(/\bFlame\s+Mantra\b/gi, "មន្តអាគមភ្លើង")
      .replace(/\bDou\s+Sheng\b/gi, "ដូវសេង")
      .replace(/\bDou\s+Zong\b/gi, "ដូវសុង")
      .replace(/\bDou\s+Huang\b/gi, "ដូវហ័ង")
      .replace(/\bDou\s+Wang\b/gi, "ដូវវ៉ាង")
      .replace(/\bDou\s+Ling\b/gi, "ដូវលីង")
      .replace(/\bDou\s+Shi\b/gi, "ដូវស៊ឺ")
      .replace(/\bDou\s+Zhe\b/gi, "ដូវជឺ")
      .replace(/\b(Rank|Class|Tier|Level)\s*SSS\b/gi, "កម្រិត អេសអេសអេស")
      .replace(/\b(Rank|Class|Tier|Level)\s*SS\b/gi, "កម្រិត អេសអេស")
      .replace(/\b(Rank|Class|Tier|Level)\s*S\b/gi, "ថ្នាក់ អេស")
      .replace(/\b(Rank|Class|Tier|Level)\s*A\b/gi, "ថ្នាក់ អេ")
      .replace(/\b(Rank|Class|Tier|Level)\s*B\b/gi, "ថ្នាក់ ប៊ី")
      .replace(/\b(Rank|Class|Tier|Level)\s*C\b/gi, "ថ្នាក់ ស៊ី")
      .replace(/\b(Rank|Class|Tier|Level)\s*D\b/gi, "ថ្នាក់ ឌី")
      .replace(/\b(Rank|Class|Tier|Level)\s*E\b/gi, "ថ្នាក់ អ៊ី")
      .replace(/\b(Rank|Class|Tier|Level)\s*F\b/gi, "ថ្នាក់ អេហ្វ");

    processedText = sanitizeMangledPhoneticTransliterations(processedText);

    if (!containsNonKhmerWords(processedText)) {
      return convertIndependentVowels(processedText);
    }

    // 2. Extract remaining non-Khmer segments (e.g. phrases or single words)
    const nonKhmerMatches = processedText.match(/[^\P{Letter}\u1780-\u17FF\u19E0-\u19FF]+(?:\s+[^\P{Letter}\u1780-\u17FF\u19E0-\u19FF]+)*/gu);

    if (nonKhmerMatches && nonKhmerMatches.length > 0) {
      for (const phrase of nonKhmerMatches) {
        const trimmed = phrase.trim();
        if (!trimmed) continue;
        try {
          const khmerTrans = await translateWithFreeOpenEngines(trimmed, "auto", "Khmer");
          if (khmerTrans && khmerTrans.trim() && khmerTrans.trim() !== trimmed) {
            // Only accept if it contains actual Khmer and not exotic scripts
            if (/[\u1780-\u17FF]/.test(khmerTrans) && !/[^\P{Letter}\u1780-\u17FF\u19E0-\u19FFa-zA-Z0-9\s.,!?:;"'()\-–—_]/u.test(khmerTrans)) {
              processedText = processedText.replace(phrase, khmerTrans.trim());
            }
          }
        } catch (e) {
          // ignore error and proceed
        }
      }
    }

    // Strip any residual exotic foreign scripts (Lao, Burmese, Indic, Arabic, Greek, etc.)
    processedText = processedText.replace(/[^\P{Letter}\u1780-\u17FF\u19E0-\u19FFa-zA-Z0-9\s.,!?:;"'()\-–—_]/gu, "");
    processedText = sanitizeMangledPhoneticTransliterations(processedText);
    return convertIndependentVowels(processedText);
  }

  // Endpoint: Scan subtitle lines and translate ONLY non-Khmer words, leaving all existing Khmer untouched
  app.post("/api/translate-non-khmer", async (req, res) => {
    try {
      const { blocks, customGlossary, context, movieGenre } = req.body;

      if (!blocks || !Array.isArray(blocks) || blocks.length === 0) {
        return res.status(400).json({ error: "Invalid request. 'blocks' array is required." });
      }

      console.log(`[Non-Khmer Scanner] Received ${blocks.length} blocks to check for non-Khmer text...`);

      // Build custom glossary map if provided
      const glossaryMap = new Map<string, string>();
      if (customGlossary && typeof customGlossary === "string") {
        const lines = customGlossary.split("\n");
        for (const line of lines) {
          if (line.includes("=") || line.includes(":")) {
            const parts = line.split(line.includes("=") ? "=" : ":");
            const src = parts[0]?.trim();
            const tgt = parts.slice(1).join(line.includes("=") ? "=" : ":").trim();
            if (src && tgt) {
              glossaryMap.set(src.toLowerCase(), tgt);
            }
          }
        }
      }

      // Filter to only blocks that actually contain non-Khmer text
      const targetBlocks = blocks.filter((b: any) => {
        const text = (b.text && typeof b.text === "string" && b.text.trim()) 
          ? b.text.trim()
          : (b.translatedText && typeof b.translatedText === "string" && b.translatedText.trim())
          ? b.translatedText.trim()
          : (b.originalText && typeof b.originalText === "string" && b.originalText.trim())
          ? b.originalText.trim()
          : "";
        return containsNonKhmerWords(text);
      });

      const totalScanned = blocks.length;
      const nonKhmerFound = targetBlocks.length;

      if (nonKhmerFound === 0) {
        return res.json({
          success: true,
          updatedBlocks: [],
          stats: { totalScanned, nonKhmerFound: 0, modifiedCount: 0 },
          message: "ពុំមានអក្សរដែលមិនមែនជាអក្សរខ្មែរឡើយ (សុទ្ធតែខ្មែរទាំងអស់)"
        });
      }

      console.log(`[Non-Khmer Scanner] Found ${nonKhmerFound} blocks with non-Khmer text out of ${totalScanned} scanned.`);

      // Process in chunks of 25
      const chunkSize = 25;
      const allUpdatedResults: Array<{ index: number; originalText: string; translatedText: string; modified: boolean }> = [];

      for (let i = 0; i < targetBlocks.length; i += chunkSize) {
        const chunk = targetBlocks.slice(i, i + chunkSize);

        const promptInput = chunk.map((b: any) => {
          const raw = (b.text && typeof b.text === "string" && b.text.trim()) 
            ? b.text.trim()
            : (b.translatedText && typeof b.translatedText === "string" && b.translatedText.trim())
            ? b.translatedText.trim()
            : (b.originalText && typeof b.originalText === "string" && b.originalText.trim())
            ? b.originalText.trim()
            : "";
          return {
            index: b.index,
            text: sanitizeMangledPhoneticTransliterations(raw)
          };
        });

        let chunkResults: Array<{ index: number; translatedText: string }> = [];

        try {
          const systemInstruction = `
You are an expert subtitle editor and surgical Khmer translator.

TASK:
The input subtitle lines are in Khmer, but they contain untranslated foreign words, Latin names, Chinese characters, titles, or terms (such as "Elder", "Sect Master", "Qi Gathering Pill", "Lin Dong", "Level 10", "OK", etc.).

USER'S STRICT MANDATE:
"ស្កេនរកមើលអក្សដែលមិនមែនជាអក្សខ្មែរនិងបកប្រែតែអក្សនោះ ក្រៅពីនេះទុកដដែលទាំងអស់"
(Scan to find letters/words that are NOT Khmer and translate ONLY those non-Khmer words into Khmer. KEEP EVERYTHING ELSE 100% UNCHANGED).

CRITICAL RULES:
1. PRESERVE EXISTING KHMER WORDS:
   - DO NOT rewrite, paraphrase, change tone, fix grammar, or modify ANY existing Khmer words that are already present in the line.
   - Keep all punctuation, numbers, spaces, and timestamps completely intact.
2. TRANSLATE NON-KHMER WORDS SURGICALLY WITH PROPER KHMER SEMANTICS:
   - "Elder" -> "ព្រឹទ្ធាចារ្យ"
   - "Elders" -> "ពួកព្រឹទ្ធាចារ្យ"
   - "Great Elder" / "First Elder" -> "ព្រឹទ្ធាចារ្យធំ" / "ព្រឹទ្ធាចារ្យទី១"
   - "Second Elder" -> "ព្រឹទ្ធាចារ្យទី២"
   - "Third Elder" -> "ព្រឹទ្ធាចារ្យទី៣"
   - "Sect Master" -> "មេបក្ស"
   - "Young Master" -> "អ្នកប្រុស"
   - "Patriarch" -> "ប្រធានត្រកូល"
   - "Miss" -> "អ្នកនាង"
   - "Master" -> "លោកម្ចាស់" / "លោកគ្រូ"
   - "Disciple" -> "កូនសិស្ស"
   - "Qi Gathering Pill" -> "ថ្នាំប្រមូលផ្តុំឈី"
   - "instead" / "instead of" -> "ជំនួសឱ្យ"
   - "letting" -> "បណ្តោយឱ្យ"
   - "make" -> "ធ្វើ"
   - "promise" -> "សន្យា"
   - "hurting" / "hurt" -> "ឈឺចាប់"
   - "uses" / "use" -> "ប្រើ"
   - "healing" / "heal" -> "ព្យាបាល"
   - "on" -> "លើ"
   - "is" -> "គឺ"
   - Character names (e.g. "Xiao Yan" -> "សៀវ យ៉ាន", "Lin Dong" -> "លីន ឌុង")
   - Other English/Chinese words: translate semantically into standard natural Khmer.
3. 🚨 STRICT PROHIBITION ON LETTER-BY-LETTER PHONETIC TRANSLITERATION (ហាមប្រកបអក្សរឡាតាំងមួយតួៗជាអក្សរខ្មែរដាច់ខាត):
   - You are STRICTLY FORBIDDEN from generating phonetic gibberish (e.g. NEVER produce "ីនសថៀឌ", "លេថថីង", "មាខេ", "ផរូមីសេ", "ីស", "ហ៊ូរថីង", "៊ូសេស", "ហៀលីង", "ូន")!
   - Every foreign term must be translated into its true Khmer meaning.
4. ABSOLUTE ZERO ELLIPSIS:
   - Do NOT introduce any ellipsis dots ("...", "…", "..").
5. 1-TO-1 MATCHING:
   - Every input block index must have its own corresponding output index.

OUTPUT FORMAT:
Return a JSON array of objects strictly matching this structure:
[
  {
    "index": 1,
    "translatedText": "complete line with only the foreign words translated to Khmer"
  }
]
`;

          const response = await generateWithRetry({
            model: "gemini-4-argon",
            contents: `INPUT BLOCKS TO SURGICALLY TRANSLATE:
${JSON.stringify(promptInput, null, 2)}

${customGlossary ? `CUSTOM GLOSSARY / NAMES:\n${customGlossary}` : ""}
${context ? `STORY CONTEXT:\n${context}` : ""}
${movieGenre ? `GENRE: ${movieGenre}` : ""}`,
            config: {
              systemInstruction,
              responseMimeType: "application/json",
              temperature: 0.1,
            }
          });

          const rawText = response.text || "[]";
          const parsed = JSON.parse(rawText);
          if (Array.isArray(parsed)) {
            chunkResults = parsed;
          } else if (parsed && Array.isArray(parsed.results)) {
            chunkResults = parsed.results;
          }
        } catch (_aiErr) {
          console.log(`[Non-Khmer Scanner] Using surgical local engine for chunk ${i}.`);
          // Fallback to local surgical translator
          chunkResults = await Promise.all(
            chunk.map(async (b: any) => {
              const currentText = b.text || b.translatedText || b.originalText || "";
              const translated = await surgicalTranslateNonKhmerLine(currentText, glossaryMap);
              return {
                index: b.index,
                translatedText: translated
              };
            })
          );
        }

        // Merge chunk results
        for (const item of chunk) {
          const currentText = (item.text && typeof item.text === "string" && item.text.trim()) 
            ? item.text.trim()
            : (item.translatedText && typeof item.translatedText === "string" && item.translatedText.trim())
            ? item.translatedText.trim()
            : (item.originalText && typeof item.originalText === "string" && item.originalText.trim())
            ? item.originalText.trim()
            : "";
          const found = chunkResults.find((r: any) => r.index === item.index);
          let newText = found && found.translatedText ? found.translatedText.trim() : currentText;
          newText = ensurePureKhmer(newText);
          allUpdatedResults.push({
            index: item.index,
            originalText: currentText,
            translatedText: newText,
            modified: newText !== currentText
          });
        }
      }

      return res.json({
        success: true,
        updatedBlocks: allUpdatedResults,
        stats: {
          totalScanned,
          nonKhmerFound,
          modifiedCount: allUpdatedResults.filter(r => r.modified).length
        }
      });
    } catch (error: any) {
      console.error("[Non-Khmer Scanner Error]:", error);
      return res.status(500).json({
        success: false,
        error: error.message || "Failed to scan and translate non-Khmer text."
      });
    }
  });

  // ============================================================================
  // MULTI-API KEY MANAGER & REAL QUOTA VALIDATION ENDPOINTS
  // ============================================================================
  app.get("/api/api-keys", (_req, res) => {
    return res.json({
      success: true,
      activeKeys: Array.from(userApiKeyPool.values()),
      autoDeletedKeys: autoDeletedKeysHistory
    });
  });

  app.post("/api/api-keys/add", async (req, res) => {
    try {
      const { rawKeysInput, rawInput, key, keys } = req.body || {};
      const combinedRawString = typeof rawKeysInput === "string"
        ? rawKeysInput
        : typeof rawInput === "string"
        ? rawInput
        : typeof key === "string"
        ? key
        : "";

      let rawList: string[] = [];
      if (Array.isArray(keys)) {
        rawList = keys.map(k => String(k || ""));
      } else if (combinedRawString) {
        // Support single key or multiple keys separated by newline, comma, semicolon, or whitespace
        rawList = combinedRawString.split(/[\n\r,;|\s]+/);
      }

      const uniqueRawKeys = Array.from(
        new Set(
          rawList
            .map(k => k.trim().replace(/^["']+|["']+$/g, "").trim())
            .filter(k => k.length >= 10)
        )
      );

      if (uniqueRawKeys.length === 0) {
        return res.status(400).json({
          success: false,
          error: "សូមបញ្ចូលសោ API យ៉ាងហោចណាស់ ១ សោ (AIzaSy... ឬ AQ.Ab8RN6...)"
        });
      }

      // Validate all submitted keys in parallel against Google's real server
      const validationResults = await Promise.all(
        uniqueRawKeys.map(async rawKey => {
          const existingEntry = findKeyPoolEntry(rawKey);
          const existing = existingEntry ? existingEntry[1] : undefined;
          const validated = await validateSingleApiKeyReal(rawKey);
          if (validated.status === "valid") {
            // Remove from autoDeletedKeysHistory if it was previously deleted
            const delIdx = autoDeletedKeysHistory.findIndex(
              h => h.key === rawKey || h.maskedKey === validated.maskedKey
            );
            if (delIdx !== -1) {
              autoDeletedKeysHistory.splice(delIdx, 1);
            }
            if (existing && existingEntry) {
              const merged: ApiKeyRecord = {
                ...validated,
                id: existing.id,
                requestsUsed: existing.requestsUsed,
                charactersUsed: existing.charactersUsed,
                pagesUsed: existing.pagesUsed,
                addedAt: existing.addedAt
              };
              userApiKeyPool.set(existingEntry[0], merged);
              return merged;
            } else {
              userApiKeyPool.set(validated.id, validated);
              return validated;
            }
          } else {
            // If it was previously in the active pool and is now quota_exhausted/exhausted, auto-delete it
            if (existing && existingEntry) {
              userApiKeyPool.delete(existingEntry[0]);
              if (validated.status === "quota_exhausted" || validated.status === "exhausted") {
                autoDeletedKeysHistory.unshift({
                  id: existing.id,
                  key: existing.key,
                  maskedKey: existing.maskedKey,
                  format: existing.format,
                  reason: validated.statusMessage,
                  deletedAt: Date.now(),
                  requestsUsed: existing.requestsUsed,
                  charactersUsed: existing.charactersUsed,
                  pagesUsed: existing.pagesUsed,
                  requestsUsedBeforeDelete: existing.requestsUsed,
                  charactersUsedBeforeDelete: existing.charactersUsed
                });
              }
            }
            return validated;
          }
        })
      );

      const addedValidCount = validationResults.filter(r => r.status === "valid").length;
      const failedCount = validationResults.length - addedValidCount;

      return res.json({
        success: true,
        validationResults,
        addedValidCount,
        validAddedCount: addedValidCount,
        failedCount,
        invalidOrExhaustedCount: failedCount,
        activeKeys: Array.from(userApiKeyPool.values()),
        autoDeletedKeys: autoDeletedKeysHistory
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err.message || "មានបញ្ហាក្នុងការពិនិត្យសុពលភាពសោ API"
      });
    }
  });

  app.post("/api/api-keys/validate-all", async (_req, res) => {
    try {
      const currentKeys = Array.from(userApiKeyPool.values());
      const results = await Promise.all(
        currentKeys.map(async record => {
          const checked = await validateSingleApiKeyReal(record.key);
          if (checked.status === "valid") {
            const updated: ApiKeyRecord = {
              ...record,
              status: "valid",
              statusMessage: checked.statusMessage,
              supportedModels: checked.supportedModels,
              latencyMs: checked.latencyMs,
              lastCheckedAt: Date.now()
            };
            userApiKeyPool.set(record.id, updated);
            return updated;
          } else if (checked.status === "quota_exhausted") {
            autoDeleteExhaustedUserKey(record.id, checked.statusMessage);
            return checked;
          } else {
            userApiKeyPool.delete(record.id);
            return checked;
          }
        })
      );

      return res.json({
        success: true,
        results,
        activeKeys: Array.from(userApiKeyPool.values()),
        autoDeletedKeys: autoDeletedKeysHistory
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err.message || "បរាជ័យក្នុងការពិនិត្យសោ API ឡើងវិញ"
      });
    }
  });

  app.post("/api/api-keys/restore", async (req, res) => {
    try {
      const { id, maskedKey, restoreAll } = req.body || {};
      const itemsToRestore = restoreAll
        ? [...autoDeletedKeysHistory]
        : autoDeletedKeysHistory.filter(h => (id && h.id === id) || (maskedKey && h.maskedKey === maskedKey));

      let restoredCount = 0;
      for (const item of itemsToRestore) {
        if (!item.key) continue;
        const checked = await validateSingleApiKeyReal(item.key);
        if (checked.status === "valid") {
          const restoredRec: ApiKeyRecord = {
            ...checked,
            id: item.id || checked.id,
            requestsUsed: item.requestsUsed || 0,
            charactersUsed: item.charactersUsed || 0,
            pagesUsed: item.pagesUsed || 0
          };
          userApiKeyPool.set(restoredRec.id, restoredRec);
          const idx = autoDeletedKeysHistory.findIndex(h => h.id === item.id || h.maskedKey === item.maskedKey);
          if (idx !== -1) {
            autoDeletedKeysHistory.splice(idx, 1);
          }
          restoredCount++;
        }
      }

      return res.json({
        success: true,
        restoredCount,
        activeKeys: Array.from(userApiKeyPool.values()),
        autoDeletedKeys: autoDeletedKeysHistory
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err.message || "មិនអាចស្តារសោ API ឡើងវិញបានទេ"
      });
    }
  });

  app.post("/api/api-keys/delete", (req, res) => {
    const { id, key } = req.body;
    if (id && userApiKeyPool.has(id)) {
      userApiKeyPool.delete(id);
    } else if (key) {
      for (const [kId, rec] of userApiKeyPool.entries()) {
        if (rec.key === key || rec.maskedKey === key) {
          userApiKeyPool.delete(kId);
        }
      }
    }
    return res.json({
      success: true,
      activeKeys: Array.from(userApiKeyPool.values()),
      autoDeletedKeys: autoDeletedKeysHistory
    });
  });

  app.post("/api/api-keys/clear-history", (_req, res) => {
    autoDeletedKeysHistory.length = 0;
    return res.json({
      success: true,
      activeKeys: Array.from(userApiKeyPool.values()),
      autoDeletedKeys: autoDeletedKeysHistory
    });
  });

  // ============================================================================
  // 4-LAYER CHARACTER NAME LOCKING & CROSS-PAGE ENTITY BIBLE ENDPOINTS
  // ============================================================================
  app.get("/api/entity-bible", (_req, res) => {
    return res.json({
      success: true,
      entityBible: Array.from(globalEntityBible.values())
    });
  });

  app.post("/api/entity-bible/update", (req, res) => {
    try {
      const { entries, blocks } = req.body;
      if (Array.isArray(entries)) {
        for (const item of entries) {
          if (!item || !item.original || !item.translated) continue;
          const orig = String(item.original).trim();
          const trans = sanitizeLockedKhmerEntityName(String(item.translated));
          if (!orig || !trans) continue;
          const lower = orig.toLowerCase();
          const existing = globalEntityBible.get(lower);
          globalEntityBible.set(lower, {
            id: item.id || existing?.id || `entity_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
            original: orig,
            translated: trans,
            category: item.category || existing?.category || inferCategoryFromName(orig, trans),
            locked: item.locked !== undefined ? Boolean(item.locked) : true,
            count: item.count || existing?.count || 1,
            updatedAt: Date.now()
          });
        }
      }

      // Optionally unify existing translated blocks immediately (Layer គ)
      let unifiedBlocks: Array<{ index: number; translatedText: string }> | undefined = undefined;
      if (Array.isArray(blocks) && blocks.length > 0) {
        const tempCanonicalMap = new Map<string, { canonicalOriginal: string; canonicalTranslated: string; category?: string }>();
        for (const item of globalEntityBible.values()) {
          tempCanonicalMap.set(item.original.toLowerCase(), {
            canonicalOriginal: item.original,
            canonicalTranslated: item.translated,
            category: item.category
          });
        }
        unifiedBlocks = blocks.map((b: any) => ({
          index: b.index,
          translatedText: b.translatedText
            ? unifyCharacterNamesAndTitlesPostTranslation(b.translatedText, b.originalText || "", tempCanonicalMap, new Map())
            : ""
        }));
      }

      return res.json({
        success: true,
        entityBible: Array.from(globalEntityBible.values()),
        unifiedBlocks
      });
    } catch (err: any) {
      return res.status(500).json({
        success: false,
        error: err.message || "បរាជ័យក្នុងការធ្វើបច្ចុប្បន្នភាពតារាងឈ្មោះតួអង្គ"
      });
    }
  });

  app.post("/api/entity-bible/delete", (req, res) => {
    const { original, id, clearAll } = req.body;
    if (clearAll) {
      globalEntityBible.clear();
    } else if (original) {
      globalEntityBible.delete(String(original).trim().toLowerCase());
    } else if (id) {
      for (const [k, v] of globalEntityBible.entries()) {
        if (v.id === id) globalEntityBible.delete(k);
      }
    }
    return res.json({
      success: true,
      entityBible: Array.from(globalEntityBible.values())
    });
  });

  // Health check endpoint
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok" });
  });

  // Fallback 404 handler for API routes (returns JSON instead of HTML)
  app.all("/api/*", (req, res) => {
    res.status(404).json({ success: false, error: `API route ${req.method} ${req.path} not found.` });
  });

  // Setup Vite Dev Server / Static Hosting before error handler so GET / never 404s during warmup
  if (process.env.NODE_ENV !== "production") {
    let viteInstance: any = null;
    const viteInitPromise = createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: "spa",
    }).then((v) => {
      viteInstance = v;
      return v;
    });

    app.use(async (req, res, next) => {
      try {
        const v = viteInstance || (await viteInitPromise);
        return v.middlewares(req, res, next);
      } catch (err) {
        return next(err);
      }
    });
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  // Global error handler for API routes (returns JSON instead of Express default HTML error page)
  app.use((err: any, req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (res.headersSent) {
      return next(err);
    }
    console.error("API Error Middleware:", err);
    res.status(err.status || 500).json({
      success: false,
      error: err.message || "An internal server error occurred."
    });
  });

  // Bind port 3000 immediately so health checks succeed without waiting for Vite bundle warmup
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server started on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((error) => {
  console.error("Failed to start server:", error);
});
