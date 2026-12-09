/**
 * Quality Watchdog & Issue Tracking System (ប្រព័ន្ធតាមដាន និងត្រួតពិនិត្យគុណភាពអត្ថបទរង/បកប្រែ)
 * Real-time interception, logging, health score calculation, and auto-healing for subtitle translations.
 */

export type QualityIssueType = 
  | 'mangled_phonetic'       // ពាក្យប្រកបសម្លេងខុស (ីនសថៀឌ, លេថថីង, មាខេ, ផរូមីសេ...)
  | 'foreign_word'           // ពាក្យបរទេស/ឡាតាំងសេសសល់ (Latin/English leftover)
  | 'independent_vowel'       // ស្រៈពេញតួមិនអនុញ្ញាត (ឥ, ឦ, ឧ, ឪ, ឫ, ឬ, ឭ, ឮ, ឯ, ឰ, ឱ, ឳ)
  | 'repetitive_dots'        // សញ្ញាចុចៗជាប់គ្នា (..., …)
  | 'empty_line';            // ជួរទទេគ្មានអត្ថបទ

export interface QualityIssueItem {
  id: string;
  blockIndex: number;
  timeRange: string;
  type: QualityIssueType;
  label: string;
  detectedSnippet: string;
  replacedWith: string;
  timestamp: number;
  healed: boolean;
  contextSnippet: string;
}

export interface QualityMetrics {
  totalBlocks: number;
  cleanBlocks: number;
  flaggedBlocks: number;
  autoHealedCount: number;
  healthScore: number; // 0 - 100
  breakdown: {
    mangledPhonetic: number;
    foreignWords: number;
    independentVowels: number;
    repetitiveDots: number;
    emptyLines: number;
  };
}

// Known mangled phonetic transliterations and their authentic Khmer meanings
export const MANGLED_PHONETIC_RULES: Array<{
  pattern: RegExp;
  replacement: string;
  detectedName: string;
  explanation: string;
}> = [
  {
    pattern: /ីនសថៀឌ\s*នៃ\s*លេថថីង/g,
    replacement: 'ជំនួសឱ្យការបណ្តោយឱ្យ',
    detectedName: 'ីនសថៀឌ នៃ លេថថីង',
    explanation: 'instead of letting -> ជំនួសឱ្យការបណ្តោយឱ្យ'
  },
  {
    pattern: /(\s|^)ីនសថៀឌ\s*នៃ(\s|$)/g,
    replacement: '$1ជំនួសឱ្យ$2',
    detectedName: 'ីនសថៀឌ នៃ',
    explanation: 'instead of -> ជំនួសឱ្យ'
  },
  {
    pattern: /ីនសថៀឌ/g,
    replacement: 'ជំនួសឱ្យ',
    detectedName: 'ីនសថៀឌ',
    explanation: 'instead -> ជំនួសឱ្យ'
  },
  {
    pattern: /លេថថីង/g,
    replacement: 'បណ្តោយឱ្យ',
    detectedName: 'លេថថីង',
    explanation: 'letting -> បណ្តោយឱ្យ'
  },
  {
    pattern: /មាខេ\s*អេ\s*ផរូមីសេ/g,
    replacement: 'ធ្វើការសន្យាមួយ',
    detectedName: 'មាខេ អេ ផរូមីសេ',
    explanation: 'make a promise -> ធ្វើការសន្យាមួយ'
  },
  {
    pattern: /មាខេ/g,
    replacement: 'ធ្វើ',
    detectedName: 'មាខេ',
    explanation: 'make -> ធ្វើ'
  },
  {
    pattern: /ផរូមីសេ/g,
    replacement: 'សន្យា',
    detectedName: 'ផរូមីសេ',
    explanation: 'promise -> សន្យា'
  },
  {
    pattern: /ហ៊ូរថីង/g,
    replacement: 'ឈឺចាប់',
    detectedName: 'ហ៊ូរថីង',
    explanation: 'hurting -> ឈឺចាប់'
  },
  {
    pattern: /៊ូសេស|យូសេស/g,
    replacement: 'ប្រើ',
    detectedName: '៊ូសេស',
    explanation: 'uses -> ប្រើ'
  },
  {
    pattern: /ហៀលីង/g,
    replacement: 'ព្យាបាល',
    detectedName: 'ហៀលីង',
    explanation: 'healing -> ព្យាបាល'
  },
  {
    pattern: /(^|[\s,.\-!?!​])ូន(?=$|[\s,.\-!?!​])/g,
    replacement: '$1លើ',
    detectedName: 'ូន (ទោល)',
    explanation: 'on -> លើ'
  },
  {
    pattern: /គាត់\s*ីស/g,
    replacement: 'គាត់',
    detectedName: 'គាត់ ីស',
    explanation: 'he is -> គាត់'
  },
  {
    pattern: /នាង\s*ីស/g,
    replacement: 'នាង',
    detectedName: 'នាង ីស',
    explanation: 'she is -> នាង'
  },
  {
    pattern: /(^|[\s,.\-!?!​])ីស(?=$|[\s,.\-!?!​])/g,
    replacement: '$1គឺ',
    detectedName: 'ីស (ទោល)',
    explanation: 'is -> គឺ'
  },
  {
    pattern: /(^|[\s,.\-!?!​])អេ\s*(?=សន្យា|ការសន្យា|ធ្វើ|ព្យាបាល)/g,
    replacement: '$1',
    detectedName: 'អេ (អត្ថបទភាសាអង់គ្លេស a)',
    explanation: 'orphan article "a" -> ដកចេញ'
  },
  {
    pattern: /យូស៊ីង|៊ូស៊ីង/g,
    replacement: 'កំពុងប្រើ',
    detectedName: 'យូស៊ីង',
    explanation: 'using -> កំពុងប្រើ'
  },
  {
    pattern: /ហ៊ើត/g,
    replacement: 'ឈឺចាប់',
    detectedName: 'ហ៊ើត',
    explanation: 'hurt -> ឈឺចាប់'
  },
  {
    pattern: /ឡេតស៍|លេតស៍/g,
    replacement: 'តោះ',
    detectedName: 'ឡេតស៍',
    explanation: "let's -> តោះ"
  }
];

// Independent Vowel Rules
export const INDEPENDENT_VOWEL_RULES: Array<{
  pattern: RegExp;
  replacement: string;
  detectedName: string;
  explanation: string;
}> = [
  { pattern: /ឲ្យ|ឲ/g, replacement: 'ឱ្យ', detectedName: 'ឲ / ឲ្យ', explanation: 'ឲ -> ឱ្យ' },
  { pattern: /ឬក៏/g, replacement: 'រឺក៏', detectedName: 'ឬក៏', explanation: 'ឬក៏ -> រឺក៏' },
  { pattern: /ឬ/g, replacement: 'រឺ', detectedName: 'ឬ', explanation: 'ឬ -> រឺ' },
  { pattern: /ឮ/g, replacement: 'លឺ', detectedName: 'ឮ', explanation: 'ឮ -> លឺ' },
  { pattern: /ឫស្សី/g, replacement: 'រឹស្សី', detectedName: 'ឫស្សី', explanation: 'ឫស្សី -> រឹស្សី' },
  { pattern: /ឫស/g, replacement: 'រឹស', detectedName: 'ឫស', explanation: 'ឫស -> រឹស' },
  { pattern: /ឫ/g, replacement: 'រឹ', detectedName: 'ឫ', explanation: 'ឫ -> រឹ' },
  { pattern: /ឭ/g, replacement: 'លឹ', detectedName: 'ឭ', explanation: 'ឭ -> លឹ' },
  { pattern: /ឥឡូវ/g, replacement: 'អីឡូវ', detectedName: 'ឥឡូវ', explanation: 'ឥឡូវ -> អីឡូវ' },
  { pattern: /ឥលូវ/g, replacement: 'អីលូវ', detectedName: 'ឥលូវ', explanation: 'ឥលូវ -> អីលូវ' },
  { pattern: /ឥវ៉ាន់/g, replacement: 'អីវ៉ាន់', detectedName: 'ឥវ៉ាន់', explanation: 'ឥវ៉ាន់ -> អីវ៉ាន់' },
  { pattern: /ឥសី/g, replacement: 'អិសី', detectedName: 'ឥសី', explanation: 'ឥសី -> អិសី' },
  { pattern: /ឥ/g, replacement: 'អិ', detectedName: 'ឥ', explanation: 'ឥ -> អិ' },
  { pattern: /ឦ/g, replacement: 'អី', detectedName: 'ឦ', explanation: 'ឦ -> អី' },
  { pattern: /ឧទាហរណ៍/g, replacement: 'អុទាហរណ៍', detectedName: 'ឧទាហរណ៍', explanation: 'ឧទាហរណ៍ -> អុទាហរណ៍' },
  { pattern: /ឧ/g, replacement: 'អុ', detectedName: 'ឧ', explanation: 'ឧ -> អុ' },
  { pattern: /ឨ/g, replacement: 'អុ', detectedName: 'ឨ', explanation: 'ឨ -> អុ' },
  { pattern: /ឩ/g, replacement: 'អូ', detectedName: 'ឩ', explanation: 'ឩ -> អូ' },
  { pattern: /ឯង/g, replacement: 'អែង', detectedName: 'ឯង', explanation: 'ឯង -> អែង' },
  { pattern: /ឯណា/g, replacement: 'អែណា', detectedName: 'ឯណា', explanation: 'ឯណា -> អែណា' },
  { pattern: /ឯណោះ/g, replacement: 'អែណោះ', detectedName: 'ឯណោះ', explanation: 'ឯណោះ -> អែណោះ' },
  { pattern: /ឯ/g, replacement: 'អែ', detectedName: 'ឯ', explanation: 'ឯ -> អែ' },
  { pattern: /ឰ/g, replacement: 'អៃ', detectedName: 'ឰ', explanation: 'ឰ -> អៃ' },
  { pattern: /ឱ(?!\u17D2\u1799)/g, replacement: 'អោ', detectedName: 'ឱ', explanation: 'ឱ -> អោ' },
  { pattern: /ឳ/g, replacement: 'អៅ', detectedName: 'ឳ', explanation: 'ឳ -> អៅ' },
];

/**
 * Scan a single piece of text and extract all detected quality issues,
 * along with returning the healed text.
 */
export function scanAndHealQualityText(
  text: string, 
  blockIndex: number, 
  timeRange: string,
  checkNonKhmer = true
): { healedText: string; issues: QualityIssueItem[] } {
  if (!text || !text.trim()) {
    return {
      healedText: text,
      issues: [{
        id: `${blockIndex}-empty-${Date.now()}`,
        blockIndex,
        timeRange,
        type: 'empty_line',
        label: 'ជួរទទេ (Empty Line)',
        detectedSnippet: '(ទទេស្អាត)',
        replacedWith: 'គ្មានអត្ថបទ',
        timestamp: Date.now(),
        healed: false,
        contextSnippet: 'ជួរនេះពុំមានអត្ថបទបកប្រែឡើយ'
      }]
    };
  }

  let healed = text;
  const issues: QualityIssueItem[] = [];

  // 1. Audit Mangled Phonetic Glitches
  for (const rule of MANGLED_PHONETIC_RULES) {
    if (rule.pattern.test(healed)) {
      // Find matching snippet
      const matches = healed.match(rule.pattern) || [];
      const matchSnippet = matches[0] || rule.detectedName;

      issues.push({
        id: `${blockIndex}-mangled-${rule.detectedName}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        blockIndex,
        timeRange,
        type: 'mangled_phonetic',
        label: `ពាក្យប្រកបខុស «${rule.detectedName}»`,
        detectedSnippet: matchSnippet.trim(),
        replacedWith: rule.replacement.replace(/\$\d/g, ''),
        timestamp: Date.now(),
        healed: true,
        contextSnippet: rule.explanation
      });

      // Apply replacement
      rule.pattern.lastIndex = 0;
      healed = healed.replace(rule.pattern, rule.replacement);
    }
  }

  // 2. Audit Independent Vowels (ស្រៈពេញតួ)
  for (const rule of INDEPENDENT_VOWEL_RULES) {
    if (rule.pattern.test(healed)) {
      const matches = healed.match(rule.pattern) || [];
      const matchSnippet = matches[0] || rule.detectedName;

      issues.push({
        id: `${blockIndex}-vowel-${rule.detectedName}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        blockIndex,
        timeRange,
        type: 'independent_vowel',
        label: `ស្រៈពេញតួ «${rule.detectedName}»`,
        detectedSnippet: matchSnippet.trim(),
        replacedWith: rule.replacement,
        timestamp: Date.now(),
        healed: true,
        contextSnippet: rule.explanation
      });

      rule.pattern.lastIndex = 0;
      healed = healed.replace(rule.pattern, rule.replacement);
    }
  }

  // 3. Audit Repetitive Ellipsis Dots (..., …)
  if (/\.{2,}|…|\.\s*\.\s*\./.test(healed)) {
    issues.push({
      id: `${blockIndex}-dots-${Date.now()}`,
      blockIndex,
      timeRange,
      type: 'repetitive_dots',
      label: 'សញ្ញាចុចៗច្រើនដង (...)',
      detectedSnippet: '...',
      replacedWith: '(លុបចេញ)',
      timestamp: Date.now(),
      healed: true,
      contextSnippet: 'សញ្ញាចុចៗជាប់គ្នាត្រូវបានលុបចេញតាមការកំណត់'
    });
    healed = healed.replace(/\.{2,}/g, '').replace(/…/g, '').replace(/\.\s*\.\s*\./g, '');
  }

  // 4. Audit Stray Latin / Foreign Words
  if (checkNonKhmer) {
    const foreignMatches = healed.match(/[A-Za-z]{2,}/g);
    if (foreignMatches && foreignMatches.length > 0) {
      const uniqueForeign = Array.from(new Set(foreignMatches));
      for (const word of uniqueForeign.slice(0, 3)) {
        issues.push({
          id: `${blockIndex}-foreign-${word}-${Date.now()}`,
          blockIndex,
          timeRange,
          type: 'foreign_word',
          label: `អក្សរបរទេស «${word}»`,
          detectedSnippet: word,
          replacedWith: 'រង់ចាំការបកប្រែ/ជំនួស',
          timestamp: Date.now(),
          healed: false,
          contextSnippet: `អក្សរឡាតាំង ${word} សេសសល់ក្នុងជួរបកប្រែ`
        });
      }
    }
  }

  // 5. Audit Stray Foreign Marks (Thai, Lao, Burmese, Indic, Arabic, Diacritics) & Orphan Khmer Vowels
  if (/[\u0E00-\u0EFF\u1000-\u109F\u0900-\u0DFF\u0600-\u06FF\u0300-\u036F]/.test(healed) || (/[\u17B4-\u17D3\u17DD]/.test(healed) && !/[\u1780-\u17B3]/.test(healed))) {
    issues.push({
      id: `${blockIndex}-straymarks-${Date.now()}`,
      blockIndex,
      timeRange,
      type: 'foreign_word',
      label: 'សញ្ញាថៃ ឬស្រៈអណ្តែតខូចទម្រង់',
      detectedSnippet: healed.slice(0, 30),
      replacedWith: '(សម្អាតចេញ)',
      timestamp: Date.now(),
      healed: true,
      contextSnippet: 'កម្ទេចសញ្ញាថៃ ឬស្រៈអណ្តែតគ្មានព្យញ្ជនៈត្រូវបានសម្អាតចោល'
    });
    // Strip Thai, Lao, Burmese, Indic, Arabic, diacritics
    healed = healed.replace(/[\u0E00-\u0EFF\u1000-\u109F\u0900-\u0DFF\u0600-\u06FF\u0370-\u04FF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF\u0300-\u036F]/g, '');
    if (!/[\u1780-\u17B3]/.test(healed)) {
      healed = healed.replace(/[\u17B4-\u17D3\u17DD]/g, '');
    }
    healed = healed.replace(/(?:^|[\s.,!?:;"'()\[\]])[\u17B4-\u17D3\u17DD]+/g, ' ');
    healed = healed.replace(/\s+/g, ' ').trim();
    if (/^[.,!?:;"'\s\-_]+$/.test(healed)) {
      healed = '';
    }
  }

  return { healedText: healed, issues };
}

/**
 * Scan all subtitle blocks, generate deep metrics, identify all issues,
 * and provide auto-healed block objects.
 */
export function auditAllSubtitleBlocks(blocks: any[]): {
  metrics: QualityMetrics;
  issues: QualityIssueItem[];
  healedBlocks: any[];
  changedCount: number;
  flaggedBlockIndices: Set<number>;
} {
  const issues: QualityIssueItem[] = [];
  const flaggedIndices = new Set<number>();
  let changedCount = 0;

  const breakdown = {
    mangledPhonetic: 0,
    foreignWords: 0,
    independentVowels: 0,
    repetitiveDots: 0,
    emptyLines: 0,
  };

  const healedBlocks = blocks.map(block => {
    // Only check translated text if available, else check original text
    const textToCheck = block.translatedText !== undefined && block.translatedText !== null && block.translatedText.length > 0
      ? block.translatedText
      : (block.status === 'completed' ? '' : block.originalText || '');

    const { healedText, issues: blockIssues } = scanAndHealQualityText(
      textToCheck,
      block.index,
      block.timeRange,
      true
    );

    if (blockIssues.length > 0) {
      flaggedIndices.add(block.index);
      issues.push(...blockIssues);

      blockIssues.forEach(iss => {
        if (iss.type === 'mangled_phonetic') breakdown.mangledPhonetic++;
        else if (iss.type === 'foreign_word') breakdown.foreignWords++;
        else if (iss.type === 'independent_vowel') breakdown.independentVowels++;
        else if (iss.type === 'repetitive_dots') breakdown.repetitiveDots++;
        else if (iss.type === 'empty_line') breakdown.emptyLines++;
      });
    }

    const hasChanged = block.translatedText !== undefined && block.translatedText !== healedText;
    if (hasChanged) {
      changedCount++;
      return {
        ...block,
        translatedText: healedText
      };
    }

    return block;
  });

  const totalBlocks = blocks.length;
  const flaggedBlocks = flaggedIndices.size;
  const cleanBlocks = Math.max(0, totalBlocks - flaggedBlocks);
  const autoHealedCount = issues.filter(i => i.healed).length;

  // Calculate Health Score (100% is pristine)
  const healthScore = totalBlocks > 0 
    ? Math.max(0, Math.round(((totalBlocks - flaggedBlocks) / totalBlocks) * 100))
    : 100;

  return {
    metrics: {
      totalBlocks,
      cleanBlocks,
      flaggedBlocks,
      autoHealedCount,
      healthScore,
      breakdown
    },
    issues,
    healedBlocks,
    changedCount,
    flaggedBlockIndices: flaggedIndices
  };
}

const STORAGE_KEY_AUDIT_LOG = 'srt_quality_watchdog_audit_trail_v1';

export function loadQualityAuditHistory(): QualityIssueItem[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_AUDIT_LOG);
    if (!raw) return [];
    return JSON.parse(raw);
  } catch (e) {
    console.warn("Failed to load quality audit history", e);
    return [];
  }
}

export function saveQualityAuditHistory(items: QualityIssueItem[]): void {
  try {
    // Keep maximum 500 recent items to prevent storage bloat
    const trimmed = items.slice(-500);
    localStorage.setItem(STORAGE_KEY_AUDIT_LOG, JSON.stringify(trimmed));
  } catch (e) {
    console.warn("Failed to save quality audit history", e);
  }
}

export function clearQualityAuditHistory(): void {
  try {
    localStorage.removeItem(STORAGE_KEY_AUDIT_LOG);
  } catch (e) {
    console.warn("Failed to clear quality audit history", e);
  }
}
