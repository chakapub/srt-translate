export interface SubtitleBlock {
  index: number;
  timeRange: string; // e.g., "00:01:20,000 --> 00:01:23,400"
  originalText: string;
  translatedText?: string;
  status: 'pending' | 'translating' | 'completed' | 'failed';
  workerModel?: string;
  sectionRange?: string;
}

/**
 * Removes musical notes (♪, ♫, ♬, ♩) and hashtags/pound signs (#).
 * Preserves parentheses (...), [...], {...}, 【...】, （...） if keeping text.
 */
export function cleanSubtitleLine(line: string): string {
  if (!line) return '';
  const trimmed = line.trim();

  if (/^[♪♫♬♩#＃\s]+$/.test(trimmed)) {
    return '';
  }

  const cleaned = trimmed
    .replace(/[♪♫♬♩#＃]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  return cleaned;
}

/**
 * Strips all square brackets [...] and custom brackets 【...】 AND all text inside them.
 */
export function stripSquareBrackets(text: string): string {
  if (!text) return '';
  let cleaned = text;
  let prev = '';
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned
      .replace(/\[[^\[\]]*\]/g, '')
      .replace(/【[^【】]*】/g, '');
  }
  // Remove orphan characters
  cleaned = cleaned.replace(/[\[\]【】]/g, '');
  return normalizeLines(cleaned);
}

/**
 * Strips all parentheses (...) and （...） AND all text inside them.
 */
export function stripParentheses(text: string): string {
  if (!text) return '';
  let cleaned = text;
  let prev = '';
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned
      .replace(/\([^()]*\)/g, '')
      .replace(/（[^（）]*）/g, '');
  }
  // Remove orphan characters
  cleaned = cleaned.replace(/[()（）]/g, '');
  return normalizeLines(cleaned);
}

/**
 * Removes musical notes (♪, ♫, ♬, ♩) and hashtags (#, ＃) AND all text associated with them.
 * This will delete any line containing a music note or hashtag completely, as they represent background music or non-vocal lyrics.
 */
export function stripMusicAndHashtag(text: string): string {
  if (!text) return '';
  
  // Split into lines and filter out any line containing musical notes or hashtags
  const lines = text.split('\n');
  const filteredLines = lines.filter(line => {
    const hasMusicOrHash = /[♪♫♬♩#＃]/.test(line);
    return !hasMusicOrHash;
  });

  return normalizeLines(filteredLines.join('\n'));
}

/**
 * Removes hyphens/dashes (- , — , –) and equals signs (=) AND any text wrapped inside them (e.g. - text - or = text =).
 */
export function stripDashesAndEquals(text: string): string {
  if (!text) return '';
  let cleaned = text;

  // Replace text wrapped inside dashes/equals
  cleaned = cleaned.replace(/-[^-–—\n]+-/g, '');
  cleaned = cleaned.replace(/–[^–\n]+–/g, '');
  cleaned = cleaned.replace(/—[^—\n]+—/g, '');
  cleaned = cleaned.replace(/=[^=\n]+=/g, '');

  // Remove single leftover dashes or equals
  cleaned = cleaned.replace(/[-—–=]/g, '');

  return normalizeLines(cleaned);
}

/**
 * Helper to normalize lines, remove double spaces and filter empty lines.
 */
function normalizeLines(text: string): string {
  const lines = text
    .split('\n')
    .map(l => l.replace(/[ \t]+/g, ' ').trim())
    .filter(l => l.length > 0);
  return lines.join('\n').trim();
}

/**
 * Strips all brackets (), [], {}, 【】, （）, 「」, 『』 AND all text inside them.
 * Also removes musical notes (♪, ♫, ♬, ♩) and hashtags (#, ＃).
 * Executed ONLY when the user explicitly clicks the "Clean ♪ & #" (សម្អាត ♪ & #) button.
 */
export function stripBracketsAndSymbols(text: string): string {
  if (!text) return '';

  let cleaned = text;

  // Remove text inside all bracket pairs
  let prev = '';
  while (cleaned !== prev) {
    prev = cleaned;
    cleaned = cleaned
      .replace(/\([^()]*\)/g, '')
      .replace(/\[[^\[\]]*\]/g, '')
      .replace(/\{[^{}]*\}/g, '')
      .replace(/【[^【】]*】/g, '')
      .replace(/（[^（）]*）/g, '')
      .replace(/「[^「」]*」/g, '')
      .replace(/『[^『』]*』/g, '');
  }

  // Remove musical notes and hashtag symbols
  cleaned = cleaned.replace(/[♪♫♬♩#＃]/g, '');

  // Strip any leftover orphan bracket characters
  cleaned = cleaned.replace(/[()\[\]{}【】（）「」『』]/g, '');

  return normalizeLines(cleaned);
}

/**
 * Permanently eradicates mangled phonetic transliterations
 * (e.g. instead -> ីនសថៀឌ, letting -> លេថថីង, make -> មាខេ, promise -> ផរូមីសេ, is -> ីស, hurting -> ហ៊ូរថីង, uses -> ៊ូសេស, healing -> ហៀលីង, on -> ូន).
 */
export function sanitizeMangledPhoneticTransliterations(text: string): string {
  if (!text) return '';
  let res = text;
  res = res.replace(/ីនសថៀឌ\s*នៃ\s*លេថថីង/g, 'ជំនួសឱ្យការបណ្តោយឱ្យ');
  res = res.replace(/(\s|^)ីនសថៀឌ\s*នៃ(\s|$)/g, '$1ជំនួសឱ្យ$2');
  res = res.replace(/ីនសថៀឌ/g, 'ជំនួសឱ្យ');
  res = res.replace(/លេថថីង/g, 'បណ្តោយឱ្យ');
  res = res.replace(/មាខេ\s*អេ\s*ផរូមីសេ/g, 'ធ្វើការសន្យាមួយ');
  res = res.replace(/មាខេ/g, 'ធ្វើ');
  res = res.replace(/ផរូមីសេ/g, 'សន្យា');
  res = res.replace(/ហ៊ូរថីង/g, 'ឈឺចាប់');
  res = res.replace(/៊ូសេស/g, 'ប្រើ');
  res = res.replace(/ហៀលីង/g, 'ព្យាបាល');
  res = res.replace(/(^|[\s,.\-!?!​])ូន(?=$|[\s,.\-!?!​])/g, '$1លើ');
  res = res.replace(/គាត់\s*ីស/g, 'គាត់');
  res = res.replace(/នាង\s*ីស/g, 'នាង');
  res = res.replace(/(^|[\s,.\-!?!​])ីស(?=$|[\s,.\-!?!​])/g, '$1គឺ');
  res = res.replace(/(^|[\s,.\-!?!​])អេ\s*(?=សន្យា|ការសន្យា|ធ្វើ)/g, '$1');
  return res;
}

/**
 * Handles action-specific subtitle cleaning.
 */
export function cleanSubtitleBlocksByAction(
  blocks: SubtitleBlock[],
  actionType: 'square' | 'parens' | 'music_hash' | 'dash_equal' | 'mangled_phonetic'
): { cleanedBlocks: SubtitleBlock[]; removedCount: number } {
  let removedCount = 0;
  const result: SubtitleBlock[] = [];

  for (const block of blocks) {
    let cleanedOrig = '';
    let cleanedTrans: string | undefined = undefined;

    if (actionType === 'square') {
      cleanedOrig = stripSquareBrackets(block.originalText);
      cleanedTrans = block.translatedText ? stripSquareBrackets(block.translatedText) : undefined;
    } else if (actionType === 'parens') {
      cleanedOrig = stripParentheses(block.originalText);
      cleanedTrans = block.translatedText ? stripParentheses(block.translatedText) : undefined;
    } else if (actionType === 'music_hash') {
      cleanedOrig = stripMusicAndHashtag(block.originalText);
      cleanedTrans = block.translatedText ? stripMusicAndHashtag(block.translatedText) : undefined;
    } else if (actionType === 'dash_equal') {
      cleanedOrig = stripDashesAndEquals(block.originalText);
      cleanedTrans = block.translatedText ? stripDashesAndEquals(block.translatedText) : undefined;
    } else if (actionType === 'mangled_phonetic') {
      cleanedOrig = sanitizeMangledPhoneticTransliterations(block.originalText);
      cleanedTrans = block.translatedText ? sanitizeMangledPhoneticTransliterations(block.translatedText) : undefined;
    } else {
      cleanedOrig = block.originalText;
      cleanedTrans = block.translatedText;
    }

    // If original text is wiped out, skip block
    if (!cleanedOrig) {
      removedCount++;
      continue;
    }

    result.push({
      ...block,
      originalText: cleanedOrig,
      translatedText: cleanedTrans && cleanedTrans.length > 0 ? cleanedTrans : undefined
    });
  }

  // Re-index sequentially from 1 to N
  const reindexed = result.map((b, idx) => ({
    ...b,
    index: idx + 1
  }));

  return { cleanedBlocks: reindexed, removedCount };
}

/**
 * Cleans an entire list of SubtitleBlocks when the user clicks the "Clean ♪ & #" button.
 * Strips bracket symbols AND text inside brackets (), {}, [], 【】, （）, 「」, 『』, ♪, #.
 * Re-indexes all blocks sequentially (1, 2, 3...).
 */
export function cleanSubtitleBlocksWithBrackets(blocks: SubtitleBlock[]): { cleanedBlocks: SubtitleBlock[]; removedCount: number } {
  let removedCount = 0;
  const result: SubtitleBlock[] = [];

  for (const block of blocks) {
    const cleanedOrig = stripBracketsAndSymbols(block.originalText);
    const cleanedTrans = block.translatedText ? stripBracketsAndSymbols(block.translatedText) : undefined;

    // If original text is wiped out (e.g. block was purely sound/music in brackets), skip block
    if (!cleanedOrig) {
      removedCount++;
      continue;
    }

    result.push({
      ...block,
      originalText: cleanedOrig,
      translatedText: cleanedTrans && cleanedTrans.length > 0 ? cleanedTrans : undefined
    });
  }

  // Re-index sequentially from 1 to N
  const reindexed = result.map((b, idx) => ({
    ...b,
    index: idx + 1
  }));

  return { cleanedBlocks: reindexed, removedCount };
}

export function cleanSubtitleBlocks(blocks: SubtitleBlock[]): { cleanedBlocks: SubtitleBlock[]; removedCount: number } {
  return cleanSubtitleBlocksWithBrackets(blocks);
}

/**
 * Parses an SRT subtitle file content into an array of SubtitleBlock objects.
 * Preserves text inside brackets/parentheses so it can be translated.
 */
export function parseSRT(srtContent: string, autoCleanSounds: boolean = false): SubtitleBlock[] {
  if (!srtContent) return [];

  // Fast single-pass line scanning - handles 100,000+ lines in milliseconds without huge regex splits
  const lines = srtContent.split(/\r\n|\r|\n/);
  const blocks: SubtitleBlock[] = [];
  
  let currentTimeRange: string | null = null;
  let currentTextLines: string[] = [];

  const commitCurrentBlock = () => {
    if (currentTimeRange && currentTextLines.length > 0) {
      let originalTextLines = currentTextLines;
      if (autoCleanSounds) {
        originalTextLines = originalTextLines
          .map(l => cleanSubtitleLine(l))
          .filter(l => l.length > 0);
      }
      const originalText = originalTextLines.join('\n').trim();
      if (originalText || !autoCleanSounds) {
        blocks.push({
          index: blocks.length + 1,
          timeRange: currentTimeRange,
          originalText: originalText || '',
          translatedText: '',
          status: 'pending'
        });
      }
    }
    currentTimeRange = null;
    currentTextLines = [];
  };

  const totalLines = lines.length;
  for (let i = 0; i < totalLines; i++) {
    const rawLine = lines[i];
    const trimmed = rawLine.trim();

    if (!trimmed) {
      // Empty line signals end of a subtitle entry
      if (currentTimeRange) {
        commitCurrentBlock();
      }
      continue;
    }

    if (currentTimeRange === null) {
      // Check if this line is a timestamp line (e.g. "00:01:20,000 --> 00:01:23,400")
      if (trimmed.includes('-->')) {
        currentTimeRange = trimmed;
      }
      // If it's not a timestamp (e.g. it's the numeric index line), ignore it and proceed
    } else {
      // If a new timestamp line appears without a preceding blank line, commit the previous block first
      if (trimmed.includes('-->')) {
        if (currentTextLines.length > 1 && /^\d+$/.test(currentTextLines[currentTextLines.length - 1].trim())) {
          currentTextLines.pop();
        }
        commitCurrentBlock();
        currentTimeRange = trimmed;
      } else {
        // We already have a timestamp line, so this is subtitle text
        currentTextLines.push(rawLine);
      }
    }
  }

  // Commit last remaining block if file did not end with blank lines
  commitCurrentBlock();

  return blocks;
}

/**
 * Converts an array of SubtitleBlock objects back into SRT file string format.
 */
export function stringifySRT(blocks: SubtitleBlock[], useTranslation: boolean = true): string {
  return blocks
    .map((block) => {
      const text = useTranslation 
        ? ((block.translatedText && block.translatedText.trim().length > 0) ? block.translatedText : block.originalText) 
        : block.originalText;
      return `${block.index}\n${block.timeRange}\n${text}`;
    })
    .join('\n\n') + '\n';
}

/**
 * Converts SRT timestamp format (e.g., "00:01:20,500" or "00:01:20.500") into milliseconds.
 */
export function timeStringToMs(timeStr: string): number {
  if (!timeStr) return 0;
  const clean = timeStr.trim();
  const [hms, msStr] = clean.includes(',') ? clean.split(',') : clean.split('.');
  if (!hms) return 0;
  const parts = hms.split(':').map(p => parseInt(p, 10) || 0);
  let h = 0, m = 0, s = 0;
  if (parts.length === 3) {
    h = parts[0];
    m = parts[1];
    s = parts[2];
  } else if (parts.length === 2) {
    m = parts[0];
    s = parts[1];
  } else if (parts.length === 1) {
    s = parts[0];
  }
  const ms = parseInt((msStr || '0').padEnd(3, '0').slice(0, 3), 10) || 0;
  return (h * 3600 + m * 60 + s) * 1000 + ms;
}

/**
 * Converts milliseconds back into standard SRT timestamp format: HH:MM:SS,mmm
 */
export function msToTimeString(totalMs: number): string {
  const safeMs = Math.max(0, Math.round(totalMs));
  const h = Math.floor(safeMs / 3600000);
  const rem1 = safeMs % 3600000;
  const m = Math.floor(rem1 / 60000);
  const rem2 = rem1 % 60000;
  const s = Math.floor(rem2 / 1000);
  const ms = rem2 % 1000;

  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/**
 * Shifts a single subtitle time range by deltaMs milliseconds.
 * Prevents start time from going negative (< 00:00:00,000).
 */
export function shiftTimeRange(timeRange: string, deltaMs: number): string {
  try {
    const parts = timeRange.split('-->').map(p => p.trim());
    if (parts.length !== 2) return timeRange;
    const startMs = timeStringToMs(parts[0]);
    const endMs = timeStringToMs(parts[1]);

    const newStartMs = Math.max(0, startMs + deltaMs);
    const newEndMs = Math.max(newStartMs, endMs + deltaMs);

    return `${msToTimeString(newStartMs)} --> ${msToTimeString(newEndMs)}`;
  } catch {
    return timeRange;
  }
}

/**
 * Shifts all subtitle blocks' time ranges by deltaMs (e.g. -100 for -0.1s).
 */
export function shiftAllSubtitleBlocks(blocks: SubtitleBlock[], deltaMs: number): SubtitleBlock[] {
  return blocks.map(block => ({
    ...block,
    timeRange: shiftTimeRange(block.timeRange, deltaMs)
  }));
}

/**
 * Estimates the duration of a subtitle in seconds from its time range string.
 * Example format: "00:01:20,000 --> 00:01:23,400"
 */
export function estimateDuration(timeRange: string): number {
  try {
    const parts = timeRange.split('-->').map(p => p.trim());
    if (parts.length !== 2) return 0;
    const startMs = timeStringToMs(parts[0]);
    const endMs = timeStringToMs(parts[1]);
    return Math.max(0, (endMs - startMs) / 1000);
  } catch {
    return 0;
  }
}

/**
 * Deletes all subtitle blocks before a specified index (e.g. if targetIndex is 10, deletes 1..9 and keeps 10..N).
 * Re-indexes the remaining blocks sequentially from 1 to N.
 * Optionally shifts timestamps so the new first block starts at 00:00:00,000.
 */
export function trimSubtitleBlocksBeforeIndex(
  blocks: SubtitleBlock[],
  targetIndex: number,
  resetTimelineToZero: boolean = false
): SubtitleBlock[] {
  const kept = blocks.filter(b => b.index >= targetIndex);
  if (kept.length === 0) return [];

  let result = kept;
  if (resetTimelineToZero && kept.length > 0) {
    const firstStartMs = timeStringToMs(kept[0].timeRange.split('-->')[0].trim());
    if (firstStartMs > 0) {
      result = shiftAllSubtitleBlocks(kept, -firstStartMs);
    }
  }

  return result.map((b, idx) => ({
    ...b,
    index: idx + 1
  }));
}

/**
 * Deletes all subtitle blocks after a specified index (e.g. if targetIndex is 10, keeps 1..10 and deletes 11..N).
 * Re-indexes the remaining blocks sequentially from 1 to N.
 */
export function trimSubtitleBlocksAfterIndex(
  blocks: SubtitleBlock[],
  targetIndex: number
): SubtitleBlock[] {
  const kept = blocks.filter(b => b.index <= targetIndex);
  return kept.map((b, idx) => ({
    ...b,
    index: idx + 1
  }));
}

/**
 * Keeps only subtitle blocks within a specified index range [startIndex, endIndex] inclusive.
 * Re-indexes the remaining blocks sequentially from 1 to N.
 * Optionally shifts timestamps so the new first block starts at 00:00:00,000.
 */
export function trimSubtitleBlocksRange(
  blocks: SubtitleBlock[],
  startIndex: number,
  endIndex: number,
  resetTimelineToZero: boolean = false
): SubtitleBlock[] {
  const minIdx = Math.min(startIndex, endIndex);
  const maxIdx = Math.max(startIndex, endIndex);
  const kept = blocks.filter(b => b.index >= minIdx && b.index <= maxIdx);
  if (kept.length === 0) return [];

  let result = kept;
  if (resetTimelineToZero && kept.length > 0) {
    const firstStartMs = timeStringToMs(kept[0].timeRange.split('-->')[0].trim());
    if (firstStartMs > 0) {
      result = shiftAllSubtitleBlocks(kept, -firstStartMs);
    }
  }

  return result.map((b, idx) => ({
    ...b,
    index: idx + 1
  }));
}

/**
 * Keeps only subtitle blocks falling within a time range [startTimeMs, endTimeMs].
 * Re-indexes the remaining blocks sequentially from 1 to N.
 */
export function trimSubtitleBlocksByTime(
  blocks: SubtitleBlock[],
  startTimeMs: number,
  endTimeMs: number,
  resetTimelineToZero: boolean = false
): SubtitleBlock[] {
  const kept = blocks.filter(b => {
    const parts = b.timeRange.split('-->').map(p => p.trim());
    if (parts.length !== 2) return false;
    const start = timeStringToMs(parts[0]);
    const end = timeStringToMs(parts[1]);
    return end >= startTimeMs && start <= endTimeMs;
  });

  if (kept.length === 0) return [];

  let result = kept;
  if (resetTimelineToZero && kept.length > 0) {
    const firstStartMs = timeStringToMs(kept[0].timeRange.split('-->')[0].trim());
    if (firstStartMs > 0) {
      result = shiftAllSubtitleBlocks(kept, -firstStartMs);
    }
  }

  return result.map((b, idx) => ({
    ...b,
    index: idx + 1
  }));
}

/**
 * Deletes a single subtitle block by index and re-indexes the remaining blocks sequentially.
 */
export function deleteSingleSubtitleBlock(
  blocks: SubtitleBlock[],
  targetIndex: number
): SubtitleBlock[] {
  const filtered = blocks.filter(b => b.index !== targetIndex);
  return filtered.map((b, idx) => ({
    ...b,
    index: idx + 1
  }));
}

/**
 * Expands a time range on both sides by deltaMs (e.g. 100ms).
 * Start time decreases by deltaMs (starts earlier, floor of 0).
 * End time increases by deltaMs (ends later).
 */
export function expandTimeRange(timeRange: string, deltaMs: number): string {
  try {
    const parts = timeRange.split('-->').map(p => p.trim());
    if (parts.length !== 2) return timeRange;
    const startMs = timeStringToMs(parts[0]);
    const endMs = timeStringToMs(parts[1]);
    const currentDuration = Math.max(0, endMs - startMs);

    if (deltaMs < 0) {
      // Shrinking: ensure we don't shrink below a sensible minimum duration (200ms)
      const minDuration = Math.min(currentDuration, 200);
      const shrinkPerSide = Math.abs(deltaMs);
      const maxPossibleShrinkPerSide = Math.max(0, (currentDuration - minDuration) / 2);
      const actualShrinkPerSide = Math.min(shrinkPerSide, maxPossibleShrinkPerSide);

      const newStartMs = Math.round(startMs + actualShrinkPerSide);
      const newEndMs = Math.round(Math.max(newStartMs + minDuration, endMs - actualShrinkPerSide));
      return `${msToTimeString(newStartMs)} --> ${msToTimeString(newEndMs)}`;
    } else {
      // Expanding: start moves earlier (min 0), end moves later
      const newStartMs = Math.max(0, startMs - deltaMs);
      const newEndMs = Math.max(newStartMs, endMs + deltaMs);
      return `${msToTimeString(newStartMs)} --> ${msToTimeString(newEndMs)}`;
    }
  } catch {
    return timeRange;
  }
}

/**
 * Expands all subtitle blocks' time ranges on both sides by deltaMs.
 */
export function expandAllSubtitleBlocks(blocks: SubtitleBlock[], deltaMs: number): SubtitleBlock[] {
  return blocks.map(block => ({
    ...block,
    timeRange: expandTimeRange(block.timeRange, deltaMs)
  }));
}

/**
 * Wraps text line(s) with a symbol at the start and end of every line.
 * e.g., "សួស្តី" -> "?សួស្តី?"
 * Prevents double-wrapping if already wrapped.
 */
export function wrapTextWithSymbol(
  text: string,
  symbol: string = '?',
  spaced: boolean = true
): string {
  if (!text) return '';
  const lines = text.split('\n');
  const processed = lines.map(line => {
    let trimmed = line.trim();
    if (!trimmed) return '';
    // Strip leading/trailing instances of symbol and whitespace iteratively to avoid duplication
    let changed = true;
    while (changed) {
      changed = false;
      trimmed = trimmed.trim();
      if (symbol && trimmed.startsWith(symbol)) {
        trimmed = trimmed.slice(symbol.length).trim();
        changed = true;
      }
      if (symbol && trimmed.endsWith(symbol)) {
        trimmed = trimmed.slice(0, trimmed.length - symbol.length).trim();
        changed = true;
      }
    }
    if (!trimmed) return symbol;
    return spaced ? `${symbol} ${trimmed} ${symbol}` : `${symbol}${trimmed}${symbol}`;
  });
  return processed.join('\n');
}

/**
 * Strips the symbol from both start and end of every line in the text.
 */
export function unwrapTextWithSymbol(
  text: string,
  symbol: string = '?'
): string {
  if (!text) return '';
  const lines = text.split('\n');
  const processed = lines.map(line => {
    let trimmed = line.trim();
    let changed = true;
    while (changed) {
      changed = false;
      trimmed = trimmed.trim();
      if (symbol && trimmed.startsWith(symbol)) {
        trimmed = trimmed.slice(symbol.length).trim();
        changed = true;
      }
      if (symbol && trimmed.endsWith(symbol)) {
        trimmed = trimmed.slice(0, trimmed.length - symbol.length).trim();
        changed = true;
      }
    }
    return trimmed;
  });
  return processed.join('\n');
}

/**
 * Wraps all subtitle blocks with a symbol at the start and end of every line.
 */
export function wrapSubtitleBlocksWithSymbol(
  blocks: SubtitleBlock[],
  symbol: string = '?',
  target: 'auto' | 'translated' | 'original' | 'both' = 'both',
  spaced: boolean = true
): { updatedBlocks: SubtitleBlock[]; modifiedCount: number } {
  let modifiedCount = 0;
  const updatedBlocks = blocks.map(block => {
    let nextOrig = block.originalText;
    let nextTrans = block.translatedText;
    let changed = false;

    if (target === 'original' || target === 'both') {
      if (nextOrig) {
        const wrapped = wrapTextWithSymbol(nextOrig, symbol, spaced);
        if (wrapped !== nextOrig) {
          nextOrig = wrapped;
          changed = true;
        }
      }
    }

    if (target === 'translated' || target === 'both') {
      if (nextTrans) {
        const wrapped = wrapTextWithSymbol(nextTrans, symbol, spaced);
        if (wrapped !== nextTrans) {
          nextTrans = wrapped;
          changed = true;
        }
      }
    }

    if (target === 'auto') {
      // Prioritize translatedText if present; otherwise wrap originalText
      if (nextTrans && nextTrans.trim().length > 0) {
        const wrapped = wrapTextWithSymbol(nextTrans, symbol, spaced);
        if (wrapped !== nextTrans) {
          nextTrans = wrapped;
          changed = true;
        }
      } else if (nextOrig) {
        const wrapped = wrapTextWithSymbol(nextOrig, symbol, spaced);
        if (wrapped !== nextOrig) {
          nextOrig = wrapped;
          changed = true;
        }
      }
    }

    if (changed) modifiedCount++;

    return {
      ...block,
      originalText: nextOrig,
      translatedText: nextTrans
    };
  });

  return { updatedBlocks, modifiedCount };
}

/**
 * Removes the symbol from the start and end of every line in all subtitle blocks.
 */
export function unwrapSubtitleBlocksWithSymbol(
  blocks: SubtitleBlock[],
  symbol: string = '?',
  target: 'auto' | 'translated' | 'original' | 'both' = 'both'
): { updatedBlocks: SubtitleBlock[]; modifiedCount: number } {
  let modifiedCount = 0;
  const updatedBlocks = blocks.map(block => {
    let nextOrig = block.originalText;
    let nextTrans = block.translatedText;
    let changed = false;

    if (target === 'original' || target === 'both' || target === 'auto') {
      if (nextOrig) {
        const unwrapped = unwrapTextWithSymbol(nextOrig, symbol);
        if (unwrapped !== nextOrig) {
          nextOrig = unwrapped;
          changed = true;
        }
      }
    }

    if (target === 'translated' || target === 'both' || target === 'auto') {
      if (nextTrans) {
        const unwrapped = unwrapTextWithSymbol(nextTrans, symbol);
        if (unwrapped !== nextTrans) {
          nextTrans = unwrapped;
          changed = true;
        }
      }
    }

    if (changed) modifiedCount++;

    return {
      ...block,
      originalText: nextOrig,
      translatedText: nextTrans
    };
  });

  return { updatedBlocks, modifiedCount };
}



