import React, { useState, useMemo } from 'react';
import { 
  ShieldCheck, 
  ShieldAlert, 
  AlertTriangle, 
  CheckCircle2, 
  RefreshCw, 
  Search, 
  Filter, 
  Download, 
  Trash2, 
  ExternalLink, 
  Sparkles, 
  X, 
  FileText,
  Activity,
  Layers,
  ArrowRight,
  Eye,
  Check
} from 'lucide-react';
import { 
  QualityIssueItem, 
  QualityMetrics, 
  QualityIssueType 
} from './monitoringUtils';

interface QualityWatchdogModalProps {
  isOpen: boolean;
  onClose: () => void;
  metrics: QualityMetrics;
  auditLogs: QualityIssueItem[];
  onDeepAuditAndHeal: () => void;
  onClearAuditLogs: () => void;
  onJumpToRow: (rowNumber: number) => void;
  onFilterTableByIssues: () => void;
}

export const QualityWatchdogModal: React.FC<QualityWatchdogModalProps> = ({
  isOpen,
  onClose,
  metrics,
  auditLogs,
  onDeepAuditAndHeal,
  onClearAuditLogs,
  onJumpToRow,
  onFilterTableByIssues,
}) => {
  const [filterType, setFilterType] = useState<string>('all');
  const [searchLogQuery, setSearchLogQuery] = useState<string>('');
  const [copiedReport, setCopiedReport] = useState<boolean>(false);

  // Filtered logs
  const filteredLogs = useMemo(() => {
    let list = auditLogs;
    if (filterType !== 'all') {
      list = list.filter(l => l.type === filterType);
    }
    if (searchLogQuery.trim()) {
      const q = searchLogQuery.toLowerCase().trim();
      list = list.filter(l => 
        l.blockIndex.toString().includes(q) ||
        l.detectedSnippet.toLowerCase().includes(q) ||
        l.replacedWith.toLowerCase().includes(q) ||
        l.label.toLowerCase().includes(q)
      );
    }
    return list;
  }, [auditLogs, filterType, searchLogQuery]);

  if (!isOpen) return null;

  const handleExportReport = () => {
    const reportLines = [
      "===========================================================",
      "  របាយការណ៍តាមដានគុណភាព SUBTITLE (QUALITY AUDIT REPORT)",
      `  កាលបរិច្ឆេទ៖ ${new Date().toLocaleString('km-KH')}`,
      "===========================================================",
      `ពិន្ទុសុខភាពអត្ថបទរង (Health Score): ${metrics.healthScore}%`,
      `ចំនួនជួរទាំងអស់ (Total Blocks): ${metrics.totalBlocks}`,
      `ជួរល្អស្អាត (Clean Blocks): ${metrics.cleanBlocks}`,
      `ជួរដែលរកឃើញបញ្ហា (Flagged Blocks): ${metrics.flaggedBlocks}`,
      `ចំនួនកំហុសបានទប់ស្កាត់ & កែស្វ័យប្រវត្តិ: ${metrics.autoHealedCount}`,
      "-----------------------------------------------------------",
      `  - ពាក្យប្រកបខុស (Mangled Phonetics): ${metrics.breakdown.mangledPhonetic}`,
      `  - ស្រៈពេញតួ (Independent Vowels): ${metrics.breakdown.independentVowels}`,
      `  - អក្សរបរទេស (Foreign Words): ${metrics.breakdown.foreignWords}`,
      `  - សញ្ញាចុចៗ (Repetitive Dots): ${metrics.breakdown.repetitiveDots}`,
      `  - ជួរទទេ (Empty Lines): ${metrics.breakdown.emptyLines}`,
      "===========================================================",
      "  កាលប្បវត្តិនៃការស្ទាក់ចាប់កំហុស (DETAILED INTERCEPTIONS):",
      "-----------------------------------------------------------",
      ...auditLogs.map((log, idx) => 
        `#${idx + 1} [ជួរ ${log.blockIndex}] (${log.timeRange}) ${log.label}: «${log.detectedSnippet}» ➔ «${log.replacedWith}» [${log.healed ? 'បានកែស្វ័យប្រវត្តិ' : 'ទាមទារការពិនិត្យ'}]`
      )
    ];

    const blob = new Blob([reportLines.join("\n")], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `Quality_Watchdog_Report_${Date.now()}.txt`;
    link.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="fixed inset-0 z-50 bg-neutral-950/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-200">
      <div 
        className="bg-white rounded-3xl shadow-2xl border border-neutral-200 w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden animate-in zoom-in-95 duration-250"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-6 py-5 border-b border-neutral-100 flex items-center justify-between bg-gradient-to-r from-neutral-900 via-neutral-800 to-indigo-950 text-white">
          <div className="flex items-center gap-3">
            <div className="p-2.5 bg-emerald-500/20 text-emerald-300 border border-emerald-400/30 rounded-2xl shadow-inner">
              <ShieldCheck className="w-6 h-6 text-emerald-400 animate-pulse" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-base sm:text-lg font-black tracking-tight">
                  ប្រព័ន្ធតាមដាន និងត្រួតពិនិត្យគុណភាព
                </h2>
                <span className="px-2 py-0.5 bg-emerald-400 text-neutral-950 text-[10px] font-black rounded-full uppercase tracking-wider">
                  Watchdog Active
                </span>
              </div>
              <p className="text-xs text-neutral-300 mt-0.5">
                តាមដានស្ទាក់ចាប់កំហុសប្រកបខុស (ីនសថៀឌ, លេថថីង, មាខេ...), ស្រៈពេញតួ, និងអក្សរឡាតាំង ២៤/៧
              </p>
            </div>
          </div>

          <button 
            onClick={onClose}
            className="p-2 text-neutral-400 hover:text-white hover:bg-white/10 rounded-xl transition-all cursor-pointer"
            title="បិទ (Close)"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Health Score & Quick Metrics Banner */}
        <div className="px-6 py-5 bg-gradient-to-b from-neutral-50 to-white border-b border-neutral-200">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
            
            {/* Health Score Circle / Card */}
            <div className="md:col-span-4 bg-white p-4 rounded-2xl border border-neutral-200 shadow-xs flex items-center gap-4">
              <div className="relative w-16 h-16 shrink-0 flex items-center justify-center rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-700 text-white shadow-md">
                <span className="text-xl font-black">{metrics.healthScore}%</span>
              </div>
              <div className="flex-1 min-w-0">
                <div className="text-[11px] font-semibold text-neutral-500 uppercase tracking-wider">
                  ពិន្ទុគុណភាព Subtitle
                </div>
                <div className="text-sm font-bold text-neutral-900 mt-0.5 flex items-center gap-1.5">
                  {metrics.healthScore >= 95 ? (
                    <>
                      <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
                      <span>ល្អឥតខ្ចោះ (Pristine)</span>
                    </>
                  ) : metrics.healthScore >= 80 ? (
                    <>
                      <span className="w-2 h-2 rounded-full bg-amber-500"></span>
                      <span>កម្រិតល្អបង្គួរ (Good)</span>
                    </>
                  ) : (
                    <>
                      <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse"></span>
                      <span>ត្រូវការពិនិត្យកែកំហុស</span>
                    </>
                  )}
                </div>
                <p className="text-[10px] text-neutral-500 mt-1">
                  {metrics.cleanBlocks} / {metrics.totalBlocks} ជួរគ្មានកំហុសទាល់តែសោះ
                </p>
              </div>
            </div>

            {/* Metric Chips Grid */}
            <div className="md:col-span-8 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
              
              {/* Auto Healed */}
              <div className="bg-emerald-50/70 border border-emerald-200 p-3 rounded-2xl flex flex-col justify-between">
                <div className="flex items-center justify-between text-emerald-800 text-[10px] font-bold">
                  <span>បានទប់ស្កាត់ & កែ</span>
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                </div>
                <div className="text-xl font-black text-emerald-950 mt-1">
                  {metrics.autoHealedCount}
                </div>
                <span className="text-[9px] text-emerald-700 font-medium mt-0.5">Auto-Healed Issues</span>
              </div>

              {/* Mangled Phonetics */}
              <div className="bg-rose-50/80 border border-rose-200 p-3 rounded-2xl flex flex-col justify-between">
                <div className="flex items-center justify-between text-rose-800 text-[10px] font-bold">
                  <span>ពាក្យប្រកបខុស</span>
                  <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                </div>
                <div className="text-xl font-black text-rose-950 mt-1">
                  {metrics.breakdown.mangledPhonetic}
                </div>
                <span className="text-[9px] text-rose-700 font-medium mt-0.5">ីនសថៀឌ, លេថថីង...</span>
              </div>

              {/* Independent Vowels */}
              <div className="bg-amber-50/80 border border-amber-200 p-3 rounded-2xl flex flex-col justify-between">
                <div className="flex items-center justify-between text-amber-900 text-[10px] font-bold">
                  <span>ស្រៈពេញតួ</span>
                  <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                </div>
                <div className="text-xl font-black text-amber-950 mt-1">
                  {metrics.breakdown.independentVowels}
                </div>
                <span className="text-[9px] text-amber-800 font-medium mt-0.5">ឲ, ឬ, ឮ, ឯ, ឱ...</span>
              </div>

              {/* Foreign Words */}
              <div className="bg-indigo-50/80 border border-indigo-200 p-3 rounded-2xl flex flex-col justify-between">
                <div className="flex items-center justify-between text-indigo-900 text-[10px] font-bold">
                  <span>ពាក្យបរទេស</span>
                  <Layers className="w-3.5 h-3.5 text-indigo-600" />
                </div>
                <div className="text-xl font-black text-indigo-950 mt-1">
                  {metrics.breakdown.foreignWords}
                </div>
                <span className="text-[9px] text-indigo-800 font-medium mt-0.5">Latin / English Words</span>
              </div>

            </div>

          </div>

          {/* Quick Action Buttons */}
          <div className="mt-4 pt-3.5 border-t border-neutral-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={onDeepAuditAndHeal}
                className="flex items-center gap-2 px-4 py-2 bg-neutral-900 hover:bg-neutral-800 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer active:scale-95"
                title="ស្កេនពិនិត្យ និងសម្អាតកំហុសទាំងអស់ក្នុង Subtitle ទាំងមូលភ្លាមៗ"
              >
                <RefreshCw className="w-3.5 h-3.5 text-emerald-400" />
                <span>ស្កេន និងជួសជុលកំហុសទាំងអស់ឡើងវិញ (Deep Audit & Fix)</span>
              </button>

              <button
                onClick={() => {
                  onFilterTableByIssues();
                  onClose();
                }}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-amber-50 hover:bg-amber-100 text-amber-950 border border-amber-300 rounded-xl text-xs font-bold transition-all cursor-pointer shadow-2xs"
                title="ចម្រាញ់បង្ហាញតែជួរណាដែលមានបញ្ហាក្នុងតារាង Subtitle ចម្បង"
              >
                <Filter className="w-3.5 h-3.5 text-amber-700" />
                <span>បង្ហាញតែជួរមានបញ្ហាក្នុងតារាង ({metrics.flaggedBlocks})</span>
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                onClick={handleExportReport}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-white hover:bg-neutral-100 border border-neutral-300 text-neutral-700 rounded-xl text-xs font-semibold transition-all cursor-pointer shadow-2xs"
                title="ទាញយករបាយការណ៍គុណភាពជាឯកសារ .txt"
              >
                <Download className="w-3.5 h-3.5 text-neutral-600" />
                <span>ទាញយករបាយការណ៍</span>
              </button>

              <button
                onClick={onClearAuditLogs}
                disabled={auditLogs.length === 0}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-semibold transition-all cursor-pointer disabled:opacity-40"
                title="សម្អាតប្រវត្តិកត់ត្រាទាំងអស់"
              >
                <Trash2 className="w-3.5 h-3.5 text-rose-600" />
                <span>សម្អាតប្រវត្តិ</span>
              </button>
            </div>
          </div>
        </div>

        {/* Audit Trail List Section */}
        <div className="flex-1 flex flex-col p-6 min-h-0 bg-white overflow-hidden">
          
          {/* Filter Bar & Search */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-600" />
              <h3 className="font-bold text-sm text-neutral-900">
                កាលប្បវត្តិនៃការស្ទាក់ចាប់កំហុស (Audit Trail Log)
              </h3>
              <span className="px-2 py-0.5 bg-neutral-100 text-neutral-700 text-xs font-black rounded-full font-mono">
                {filteredLogs.length} ព្រឹត្តិការណ៍
              </span>
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:w-64">
                <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchLogQuery}
                  onChange={(e) => setSearchLogQuery(e.target.value)}
                  placeholder="ស្វែងរកកំហុស, លេខជួរ (#12)..."
                  className="w-full pl-8 pr-3 py-1.5 text-xs bg-neutral-50 hover:bg-neutral-100 border border-neutral-200 rounded-xl focus:outline-none focus:ring-1 focus:ring-neutral-900"
                />
              </div>
            </div>
          </div>

          {/* Issue Type Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5 mb-3.5 pb-2 border-b border-neutral-100 text-xs">
            <button
              onClick={() => setFilterType('all')}
              className={`px-3 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                filterType === 'all' 
                  ? 'bg-neutral-900 text-white' 
                  : 'bg-neutral-100 text-neutral-600 hover:bg-neutral-200'
              }`}
            >
              ទាំងអស់ ({auditLogs.length})
            </button>
            <button
              onClick={() => setFilterType('mangled_phonetic')}
              className={`px-3 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                filterType === 'mangled_phonetic' 
                  ? 'bg-rose-600 text-white' 
                  : 'bg-rose-50 text-rose-800 hover:bg-rose-100 border border-rose-200'
              }`}
            >
              ពាក្យប្រកបខុស ({metrics.breakdown.mangledPhonetic})
            </button>
            <button
              onClick={() => setFilterType('independent_vowel')}
              className={`px-3 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                filterType === 'independent_vowel' 
                  ? 'bg-amber-600 text-white' 
                  : 'bg-amber-50 text-amber-900 hover:bg-amber-100 border border-amber-200'
              }`}
            >
              ស្រៈពេញតួ ({metrics.breakdown.independentVowels})
            </button>
            <button
              onClick={() => setFilterType('foreign_word')}
              className={`px-3 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                filterType === 'foreign_word' 
                  ? 'bg-indigo-600 text-white' 
                  : 'bg-indigo-50 text-indigo-900 hover:bg-indigo-100 border border-indigo-200'
              }`}
            >
              អក្សរបរទេស ({metrics.breakdown.foreignWords})
            </button>
            <button
              onClick={() => setFilterType('repetitive_dots')}
              className={`px-3 py-1 rounded-lg font-bold transition-all cursor-pointer ${
                filterType === 'repetitive_dots' 
                  ? 'bg-purple-600 text-white' 
                  : 'bg-purple-50 text-purple-900 hover:bg-purple-100 border border-purple-200'
              }`}
            >
              សញ្ញាចុចៗ ({metrics.breakdown.repetitiveDots})
            </button>
          </div>

          {/* Events Scroll Area */}
          <div className="flex-1 overflow-y-auto pr-1 flex flex-col gap-2.5">
            {filteredLogs.length === 0 ? (
              <div className="flex-1 flex flex-col items-center justify-center py-12 text-center text-neutral-400">
                <div className="w-12 h-12 rounded-full bg-emerald-50 text-emerald-600 flex items-center justify-center mb-3">
                  <ShieldCheck className="w-7 h-7" />
                </div>
                <p className="text-sm font-bold text-neutral-700">គ្មានកំហុសណាមួយត្រូវបានរកឃើញឡើយ!</p>
                <p className="text-xs text-neutral-500 mt-1 max-w-sm">
                  ប្រព័ន្ធតាមដានកំពុងដំណើរការជាប្រចាំ។ រាល់ពេលមានពាក្យប្រកបខុសដូចជា « ីនសថៀឌ » ឬ « លេថថីង » វានឹងស្ទាក់ចាប់ និងកត់ត្រានៅទីនេះភ្លាម។
                </p>
              </div>
            ) : (
              filteredLogs.map((log) => {
                const isMangled = log.type === 'mangled_phonetic';
                const isVowel = log.type === 'independent_vowel';
                const isForeign = log.type === 'foreign_word';

                return (
                  <div 
                    key={log.id}
                    className={`p-3.5 rounded-2xl border transition-all flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 ${
                      isMangled 
                        ? 'bg-rose-50/50 border-rose-200 hover:bg-rose-50' 
                        : isVowel 
                        ? 'bg-amber-50/50 border-amber-200 hover:bg-amber-50'
                        : isForeign
                        ? 'bg-indigo-50/50 border-indigo-200 hover:bg-indigo-50'
                        : 'bg-neutral-50 border-neutral-200 hover:bg-neutral-100'
                    }`}
                  >
                    {/* Left info: Block index, timestamp, badge */}
                    <div className="flex items-start gap-3 flex-1 min-w-0">
                      <div className="px-2.5 py-1 bg-white border border-neutral-200 rounded-xl font-mono text-xs font-black text-neutral-800 shrink-0 shadow-2xs">
                        #{log.blockIndex}
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${
                            isMangled 
                              ? 'bg-rose-200 text-rose-900' 
                              : isVowel 
                              ? 'bg-amber-200 text-amber-950'
                              : isForeign
                              ? 'bg-indigo-200 text-indigo-950'
                              : 'bg-neutral-200 text-neutral-800'
                          }`}>
                            {log.label}
                          </span>
                          <span className="text-[10px] text-neutral-400 font-mono">
                            {log.timeRange}
                          </span>
                        </div>

                        {/* Snippet comparison: Detected vs Replaced */}
                        <div className="mt-2 flex items-center gap-2 flex-wrap text-xs">
                          <div className="px-2 py-0.5 bg-rose-100 text-rose-900 font-bold rounded-lg border border-rose-300">
                            កំហុស៖ <span className="line-through">{log.detectedSnippet}</span>
                          </div>
                          
                          <ArrowRight className="w-3.5 h-3.5 text-neutral-400 shrink-0" />

                          <div className="px-2 py-0.5 bg-emerald-100 text-emerald-950 font-black rounded-lg border border-emerald-300 flex items-center gap-1">
                            <Check className="w-3 h-3 text-emerald-700" />
                            <span>កែជា៖ {log.replacedWith}</span>
                          </div>
                        </div>

                        {/* Explanation Context */}
                        {log.contextSnippet && (
                          <div className="text-[11px] text-neutral-600 mt-1 italic">
                            💡 {log.contextSnippet}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Right action: Jump to row */}
                    <div className="shrink-0 flex items-center gap-2 w-full sm:w-auto justify-end pt-2 sm:pt-0 border-t sm:border-t-0 border-neutral-200">
                      <button
                        onClick={() => {
                          onJumpToRow(log.blockIndex);
                          onClose();
                        }}
                        className="px-3 py-1.5 bg-white hover:bg-neutral-100 border border-neutral-300 text-neutral-800 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs active:scale-95"
                        title="លោតទៅកាន់ជួរនេះក្នុងតារាងកែសម្រួល Subtitle"
                      >
                        <Eye className="w-3.5 h-3.5 text-neutral-600" />
                        <span>លោតទៅជួរ #{log.blockIndex}</span>
                      </button>
                    </div>

                  </div>
                );
              })
            )}
          </div>

        </div>

        {/* Footer */}
        <div className="px-6 py-4 border-t border-neutral-200 bg-neutral-50 flex items-center justify-between">
          <div className="text-xs text-neutral-500 flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500"></span>
            <span>ប្រព័ន្ធស្ទាក់ចាប់ដំណើរការស្វ័យប្រវត្តិតាមពេលវេលាជាក់ស្តែង (Real-time Watchdog Online)</span>
          </div>

          <button
            onClick={onClose}
            className="px-5 py-2 bg-neutral-900 hover:bg-neutral-800 text-white font-bold text-xs rounded-xl transition-all cursor-pointer"
          >
            យល់ព្រម (Done)
          </button>
        </div>

      </div>
    </div>
  );
};
