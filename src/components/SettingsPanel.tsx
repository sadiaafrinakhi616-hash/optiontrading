import React, { useEffect, useRef, useState } from 'react';
import { Check, ChevronDown, Globe, Image as ImageIcon, Minus, MoonStar, Plus, Sun, Sunrise, Trash2, X } from 'lucide-react';
import {
  DOWN_CANDLE_COLOR_OPTIONS,
  LANGUAGE_OPTIONS,
  TIMEZONE_OPTIONS,
  UP_CANDLE_COLOR_OPTIONS,
  clampChartBgOpacity,
  clampGridOpacity,
  getUiText,
  type PlatformLanguage,
  type PlatformSettings,
  type ThemeTemplate,
} from '../utils/platformSettings';
import { processChartBackgroundFile } from '../utils/imageUpload';

interface SettingsPanelProps {
  settings: PlatformSettings;
  onUpdateSettings: (patch: Partial<PlatformSettings>) => void;
  onClose: () => void;
}

export const SettingsPanel: React.FC<SettingsPanelProps> = ({
  settings,
  onUpdateSettings,
  onClose,
}) => {
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [tzMenuOpen, setTzMenuOpen] = useState(false);
  const [bgError, setBgError] = useState<string | null>(null);
  const [bgLoading, setBgLoading] = useState(false);
  const langRef = useRef<HTMLDivElement>(null);
  const tzRef = useRef<HTMLDivElement>(null);
  const bgFileInputRef = useRef<HTMLInputElement>(null);

  const handleBackgroundFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setBgError(null);
    setBgLoading(true);
    try {
      const dataUrl = await processChartBackgroundFile(file);
      onUpdateSettings({ chartBgImage: dataUrl });
    } catch (err) {
      setBgError(err instanceof Error ? err.message : 'Failed to load image.');
    } finally {
      setBgLoading(false);
    }
  };

  const isLight = settings.themeTemplate === 'light';
  const isTwilight = settings.themeTemplate === 'twilight';
  const labels = getUiText(settings.language);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (langRef.current && !langRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
      if (tzRef.current && !tzRef.current.contains(e.target as Node)) {
        setTzMenuOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setLangMenuOpen(false);
        setTzMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, []);

  const currentLangOption =
    LANGUAGE_OPTIONS.find((opt) => opt.value === settings.language) ?? LANGUAGE_OPTIONS[0];
  const currentTzOption =
    TIMEZONE_OPTIONS.find((opt) => opt.offsetMinutes === settings.timezoneOffsetMinutes) ??
    TIMEZONE_OPTIONS[2];

  const panelBg = isLight
    ? 'bg-[#f1f5f9] text-slate-900'
    : isTwilight
      ? 'bg-[#1a2234] text-slate-100'
      : 'bg-[#151a24] text-slate-100';

  const notchLabelBg = isLight
    ? 'bg-[#f1f5f9] text-slate-500'
    : isTwilight
      ? 'bg-[#1a2234] text-slate-400'
      : 'bg-[#151a24] text-slate-400';

  const fieldBoxClass = isLight
    ? 'border-slate-300 bg-white/80 hover:border-slate-400 text-slate-900'
    : 'border-white/[0.14] bg-transparent hover:border-white/[0.26] text-white';

  const dropdownMenuClass = isLight
    ? 'bg-white border-slate-200 text-slate-800 shadow-xl'
    : 'bg-[#1e2533] border-white/[0.12] text-slate-100 shadow-2xl';

  const templateOptions: {
    id: ThemeTemplate;
    label: string;
    icon: React.ReactNode;
  }[] = [
    {
      id: 'light',
      label: labels.lightMode,
      icon: <Sun className="w-[18px] h-[18px] text-[#f59e0b] shrink-0" aria-hidden="true" />,
    },
    {
      id: 'twilight',
      label: labels.twilight,
      icon: <Sunrise className="w-[18px] h-[18px] text-[#f59e0b] shrink-0" aria-hidden="true" />,
    },
    {
      id: 'full_night',
      label: labels.fullNight,
      icon: <MoonStar className="w-[18px] h-[18px] text-[#f59e0b] shrink-0" aria-hidden="true" />,
    },
  ];

  return (
    <div
      data-testid="settings-drawer"
      className={`w-full h-full flex flex-col overflow-y-auto ${panelBg}`}
    >
      {/* Compact Header */}
      <div
        className={`px-4 pt-3.5 pb-2.5 flex items-center justify-between border-b shrink-0 ${
          isLight ? 'border-slate-200' : 'border-white/[0.06]'
        }`}
      >
        <h2 className="text-[15px] font-bold tracking-tight">{labels.settings}</h2>
        <button
          type="button"
          onClick={onClose}
          data-testid="settings-close-btn"
          aria-label="Close settings"
          className={`w-7 h-7 rounded-lg flex items-center justify-center transition-colors cursor-pointer ${
            isLight
              ? 'text-slate-500 hover:text-slate-900 hover:bg-slate-200/70'
              : 'text-slate-400 hover:text-white hover:bg-white/[0.08]'
          }`}
        >
          <X className="w-4 h-4" aria-hidden="true" />
        </button>
      </div>

      <div className="p-4 flex flex-col gap-5">
        {/* Language Floating-Label Dropdown */}
        <div className="relative" ref={langRef}>
          <span
            className={`absolute -top-2 left-3 px-1 text-[11px] font-medium z-10 pointer-events-none ${notchLabelBg}`}
          >
            {labels.language}
          </span>
          <button
            type="button"
            data-testid="settings-language-trigger"
            aria-expanded={langMenuOpen}
            onClick={() => {
              setLangMenuOpen((prev) => !prev);
              setTzMenuOpen(false);
            }}
            className={`w-full h-[46px] px-3.5 rounded-[8px] border flex items-center justify-between gap-2 text-[14px] font-semibold transition-colors cursor-pointer ${fieldBoxClass}`}
          >
            <span className="flex items-center gap-2.5 min-w-0">
              <Globe
                className={`w-[18px] h-[18px] shrink-0 ${isLight ? 'text-slate-500' : 'text-slate-400'}`}
                aria-hidden="true"
              />
              <span className="truncate">{currentLangOption.label}</span>
            </span>
            <ChevronDown
              className={`w-4 h-4 shrink-0 transition-transform ${
                langMenuOpen ? 'rotate-180' : ''
              } ${isLight ? 'text-slate-500' : 'text-slate-400'}`}
              aria-hidden="true"
            />
          </button>

          {langMenuOpen && (
            <div
              data-testid="settings-language-menu"
              role="menu"
              className={`absolute left-0 right-0 top-full mt-1.5 rounded-xl border p-1.5 z-30 flex flex-col gap-0.5 ${dropdownMenuClass}`}
            >
              {LANGUAGE_OPTIONS.map((opt) => {
                const active = opt.value === settings.language;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    data-testid={`settings-language-${opt.value}`}
                    onClick={() => {
                      onUpdateSettings({ language: opt.value as PlatformLanguage });
                      setLangMenuOpen(false);
                    }}
                    className={`w-full px-3 py-2 rounded-lg text-[13px] font-semibold flex items-center justify-between text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#0284c7] text-white'
                        : isLight
                          ? 'hover:bg-slate-100 text-slate-800'
                          : 'hover:bg-white/[0.08] text-slate-200'
                    }`}
                  >
                    <span>{opt.label}</span>
                    {active && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Timezone Floating-Label Dropdown */}
        <div className="relative" ref={tzRef}>
          <span
            className={`absolute -top-2 left-3 px-1 text-[11px] font-medium z-10 pointer-events-none ${notchLabelBg}`}
          >
            {labels.timezone}
          </span>
          <button
            type="button"
            data-testid="settings-timezone-trigger"
            aria-expanded={tzMenuOpen}
            onClick={() => {
              setTzMenuOpen((prev) => !prev);
              setLangMenuOpen(false);
            }}
            className={`w-full h-[46px] px-3.5 rounded-[8px] border flex items-center justify-between gap-2 text-[14px] font-semibold transition-colors cursor-pointer ${fieldBoxClass}`}
          >
            <span className="font-mono tabular-nums truncate">{currentTzOption.label}</span>
            <ChevronDown
              className={`w-4 h-4 shrink-0 transition-transform ${
                tzMenuOpen ? 'rotate-180' : ''
              } ${isLight ? 'text-slate-500' : 'text-slate-400'}`}
              aria-hidden="true"
            />
          </button>

          {tzMenuOpen && (
            <div
              data-testid="settings-timezone-menu"
              role="menu"
              className={`absolute left-0 right-0 top-full mt-1.5 max-h-56 overflow-y-auto rounded-xl border p-1.5 z-30 flex flex-col gap-0.5 ${dropdownMenuClass}`}
            >
              {TIMEZONE_OPTIONS.map((tz) => {
                const active = tz.offsetMinutes === settings.timezoneOffsetMinutes;
                return (
                  <button
                    key={tz.offsetMinutes}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    data-testid={`settings-timezone-${tz.offsetMinutes}`}
                    onClick={() => {
                      onUpdateSettings({ timezoneOffsetMinutes: tz.offsetMinutes });
                      setTzMenuOpen(false);
                    }}
                    className={`w-full px-3 py-2 rounded-lg text-[13px] font-mono tabular-nums font-semibold flex items-center justify-between text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-[#0284c7] text-white'
                        : isLight
                          ? 'hover:bg-slate-100 text-slate-800'
                          : 'hover:bg-white/[0.08] text-slate-200'
                    }`}
                  >
                    <span>{tz.label}</span>
                    {active && <Check className="w-3.5 h-3.5" aria-hidden="true" />}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* TEMPLATE Section (Light Mode / Twilight / Full Night) */}
        <div className="flex flex-col gap-2.5">
          <div
            className={`text-[11px] font-bold uppercase tracking-wider ${
              isLight ? 'text-slate-500' : 'text-slate-300'
            }`}
          >
            {labels.template}
          </div>

          <div className="flex flex-col gap-2.5">
            {templateOptions.map((tpl) => {
              const isSelected = settings.themeTemplate === tpl.id;
              return (
                <button
                  key={tpl.id}
                  type="button"
                  role="radio"
                  aria-checked={isSelected}
                  data-testid={`settings-theme-${tpl.id}`}
                  onClick={() => onUpdateSettings({ themeTemplate: tpl.id })}
                  className={`w-full h-[46px] px-4 rounded-full border flex items-center justify-between transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-white text-[#0f172a] border-white font-semibold shadow-lg shadow-black/25'
                      : isLight
                        ? 'bg-slate-200/60 hover:bg-slate-200 border-slate-300 text-slate-700 font-medium'
                        : 'bg-transparent hover:bg-white/[0.04] border-white/[0.1] text-slate-200 font-medium'
                  }`}
                >
                  <span className="flex items-center gap-3 text-[14px]">
                    {tpl.icon}
                    <span>{tpl.label}</span>
                  </span>
                  <span
                    aria-hidden="true"
                    className={`w-5 h-5 rounded-full transition-colors ${
                      isSelected
                        ? 'bg-[#0284c7]'
                        : isLight
                          ? 'bg-slate-300/80'
                          : 'bg-white/[0.09]'
                    }`}
                  />
                </button>
              );
            })}
          </div>
        </div>

        {/* Candle Color Pickers (Up Trend / Down Trend) */}
        <div className="flex flex-col gap-2.5 pt-0.5">
          {/* Up Trend */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <span
                className="w-3.5 h-3.5 rounded-full shrink-0"
                style={{ backgroundColor: settings.upCandleColor }}
                aria-hidden="true"
              />
              <span className="text-[12.5px] font-semibold tracking-tight">Up Trend</span>
            </div>
            <div
              className={`rounded-lg px-2.5 py-2 flex items-center justify-between gap-1.5 ${
                isLight ? 'bg-slate-200/80' : 'bg-[#252b38]'
              }`}
            >
              {UP_CANDLE_COLOR_OPTIONS.map((opt) => {
                const active = settings.upCandleColor.toLowerCase() === opt.hex.toLowerCase();
                return (
                  <button
                    key={opt.hex}
                    type="button"
                    aria-label={`Up candle color ${opt.label}`}
                    aria-pressed={active}
                    data-testid={`settings-up-color-${opt.hex.slice(1)}`}
                    onClick={() => onUpdateSettings({ upCandleColor: opt.hex })}
                    style={{ backgroundColor: opt.hex }}
                    className={`w-6 h-6 rounded-[5px] flex items-center justify-center transition-transform cursor-pointer hover:scale-105 ${
                      active ? 'ring-1 ring-white/50 scale-105' : 'border border-black/15'
                    }`}
                  >
                    {active && (
                      <Check
                        className={`w-3.5 h-3.5 stroke-[3] ${
                          opt.lightCheck ? 'text-slate-900' : 'text-white'
                        }`}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Down Trend */}
          <div className="flex flex-col gap-1.5">
            <div className="flex items-center gap-2">
              <span
                className="w-3.5 h-3.5 rounded-full shrink-0 border border-white/10"
                style={{ backgroundColor: settings.downCandleColor }}
                aria-hidden="true"
              />
              <span className="text-[12.5px] font-semibold tracking-tight">Down Trend</span>
            </div>
            <div
              className={`rounded-lg px-2.5 py-2 flex items-center justify-between gap-1.5 ${
                isLight ? 'bg-slate-200/80' : 'bg-[#252b38]'
              }`}
            >
              {DOWN_CANDLE_COLOR_OPTIONS.map((opt) => {
                const active = settings.downCandleColor.toLowerCase() === opt.hex.toLowerCase();
                return (
                  <button
                    key={opt.hex}
                    type="button"
                    aria-label={`Down candle color ${opt.label}`}
                    aria-pressed={active}
                    data-testid={`settings-down-color-${opt.hex.slice(1)}`}
                    onClick={() => onUpdateSettings({ downCandleColor: opt.hex })}
                    style={{ backgroundColor: opt.hex }}
                    className={`w-6 h-6 rounded-[5px] flex items-center justify-center transition-transform cursor-pointer hover:scale-105 ${
                      active ? 'ring-1 ring-white/50 scale-105' : 'border border-white/10'
                    }`}
                  >
                    {active && (
                      <Check
                        className={`w-3.5 h-3.5 stroke-[3] ${
                          opt.lightCheck ? 'text-slate-900' : 'text-white'
                        }`}
                        aria-hidden="true"
                      />
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* BACKGROUND Section */}
        <div className="flex flex-col gap-2 pt-0.5">
          <div
            className={`text-[10.5px] font-bold uppercase tracking-wider ${
              isLight ? 'text-slate-500' : 'text-slate-300'
            }`}
          >
            BACKGROUND
          </div>

          <input
            ref={bgFileInputRef}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            className="hidden"
            data-testid="settings-chart-bg-input"
            onChange={handleBackgroundFileChange}
          />

          <button
            type="button"
            disabled={bgLoading}
            data-testid="settings-chart-bg-upload"
            onClick={() => bgFileInputRef.current?.click()}
            className={`w-full rounded-[8px] border border-dashed px-3 py-2 flex items-center justify-center gap-2.5 transition-colors cursor-pointer disabled:opacity-60 ${
              isLight
                ? 'border-[#0284c7] bg-sky-50 hover:bg-sky-100/80 text-slate-900'
                : 'border-[#0284c7]/80 bg-[#0d2238]/65 hover:bg-[#102c48]/80 text-white'
            }`}
          >
            <span className="w-7 h-7 rounded-[5px] bg-[#1d9bf0]/15 flex items-center justify-center shrink-0">
              <ImageIcon className="w-4 h-4 text-[#1d9bf0]" aria-hidden="true" />
            </span>
            <span className="flex flex-col items-start text-left leading-tight">
              <span className="text-[12.5px] font-semibold">
                {bgLoading ? 'Loading…' : 'Choose file'}
              </span>
              <span
                className={`text-[10.5px] ${
                  isLight ? 'text-slate-500' : 'text-slate-300'
                }`}
              >
                (Max size — 2 Mb)
              </span>
            </span>
          </button>

          {bgError && (
            <p className="text-[11px] text-rose-400 font-medium" role="alert">
              {bgError}
            </p>
          )}

          {settings.chartBgImage && (
            <div
              className={`rounded-lg border p-2 flex flex-col gap-2 ${
                isLight
                  ? 'border-slate-300 bg-white/80'
                  : 'border-white/[0.1] bg-black/25'
              }`}
            >
              <div className="flex items-center gap-2">
                <img
                  src={settings.chartBgImage}
                  alt="Chart background preview"
                  className="w-11 h-7 rounded object-cover border border-white/10 shrink-0"
                />
                <span className="text-[11.5px] font-medium flex-1 truncate">
                  Background active
                </span>
                <button
                  type="button"
                  data-testid="settings-chart-bg-remove"
                  onClick={() => {
                    setBgError(null);
                    onUpdateSettings({ chartBgImage: null });
                  }}
                  aria-label="Remove chart background"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10.5px] font-semibold bg-rose-500/15 hover:bg-rose-500/25 text-rose-400 transition-colors cursor-pointer"
                >
                  <Trash2 className="w-3 h-3" aria-hidden="true" />
                  Remove
                </button>
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`text-[10.5px] font-medium shrink-0 ${
                    isLight ? 'text-slate-600' : 'text-slate-400'
                  }`}
                >
                  Opacity
                </span>
                <input
                  type="range"
                  min={10}
                  max={100}
                  step={5}
                  value={Math.round(settings.chartBgOpacity * 100)}
                  aria-label="Chart background opacity"
                  onChange={(e) =>
                    onUpdateSettings({
                      chartBgOpacity: clampChartBgOpacity(Number(e.target.value) / 100),
                    })
                  }
                  className="flex-1 accent-[#0284c7] h-1 cursor-pointer"
                />
                <span className="text-[10.5px] font-mono tabular-nums w-7 text-right">
                  {Math.round(settings.chartBgOpacity * 100)}%
                </span>
              </div>
            </div>
          )}
        </div>

        {/* PLATFORM Section (Grid's opacity, Auto-scrolling, 1-click trade) */}
        <div className="flex flex-col gap-3.5 pt-1">
          <div
            className={`text-[11px] font-bold uppercase tracking-wider ${
              isLight ? 'text-slate-500' : 'text-slate-300'
            }`}
          >
            {labels.platform}
          </div>

          {/* Grid's opacity stepper */}
          <div className="relative">
            <span
              className={`absolute -top-2 left-3 px-1 text-[11px] font-medium z-10 pointer-events-none ${notchLabelBg}`}
            >
              {labels.gridOpacity}
            </span>
            <div
              className={`w-full h-[46px] px-3 rounded-[8px] border flex items-center justify-between ${fieldBoxClass}`}
            >
              <button
                type="button"
                data-testid="settings-grid-opacity-dec"
                aria-label="Decrease grid opacity"
                disabled={settings.gridOpacity <= 0}
                onClick={() =>
                  onUpdateSettings({
                    gridOpacity: clampGridOpacity(settings.gridOpacity - 1),
                  })
                }
                className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  isLight
                    ? 'bg-slate-200 hover:bg-slate-300 text-slate-800'
                    : 'bg-white/[0.12] hover:bg-white/[0.2] text-white'
                }`}
              >
                <Minus className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              <span
                data-testid="settings-grid-opacity-value"
                className="text-[15px] font-mono tabular-nums font-semibold"
              >
                {settings.gridOpacity}
              </span>

              <button
                type="button"
                data-testid="settings-grid-opacity-inc"
                aria-label="Increase grid opacity"
                disabled={settings.gridOpacity >= 20}
                onClick={() =>
                  onUpdateSettings({
                    gridOpacity: clampGridOpacity(settings.gridOpacity + 1),
                  })
                }
                className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                  isLight
                    ? 'bg-slate-200 hover:bg-slate-300 text-slate-800'
                    : 'bg-white/[0.12] hover:bg-white/[0.2] text-white'
                }`}
              >
                <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Auto-scrolling checkbox */}
          <button
            type="button"
            role="checkbox"
            aria-checked={settings.autoScrolling}
            data-testid="settings-auto-scroll-toggle"
            onClick={() =>
              onUpdateSettings({ autoScrolling: !settings.autoScrolling })
            }
            className="flex flex-col items-start gap-1 text-left cursor-pointer group"
          >
            <span className="flex items-center gap-2.5">
              <span
                className={`w-[18px] h-[18px] rounded-[4px] flex items-center justify-center border transition-colors ${
                  settings.autoScrolling
                    ? 'bg-[#0284c7] border-[#0284c7] text-white'
                    : isLight
                      ? 'bg-white border-slate-400 text-transparent'
                      : 'bg-transparent border-white/25 text-transparent'
                }`}
              >
                <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />
              </span>
              <span className="text-[14px] font-semibold leading-tight">
                {labels.autoScrolling}
              </span>
            </span>
            <span
              className={`text-[12px] leading-snug ${
                isLight ? 'text-slate-500' : 'text-slate-400'
              }`}
            >
              {labels.autoScrollingDesc}
            </span>
          </button>

          {/* 1-click trade checkbox */}
          <button
            type="button"
            role="checkbox"
            aria-checked={settings.oneClickTrade}
            data-testid="settings-one-click-toggle"
            onClick={() =>
              onUpdateSettings({ oneClickTrade: !settings.oneClickTrade })
            }
            className="flex items-center gap-2.5 text-left cursor-pointer group pt-0.5"
          >
            <span
              className={`w-[18px] h-[18px] rounded-[4px] flex items-center justify-center border transition-colors ${
                settings.oneClickTrade
                  ? 'bg-[#0284c7] border-[#0284c7] text-white'
                  : isLight
                    ? 'bg-white border-slate-400 text-transparent'
                    : 'bg-transparent border-white/25 text-transparent'
              }`}
            >
              <Check className="w-3 h-3 stroke-[3]" aria-hidden="true" />
            </span>
            <span className="text-[14px] font-semibold leading-tight">
              {labels.oneClickTrade}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
