import React from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ArrowDown,
  Loader2,
} from 'lucide-react';
import type { FeatureAlert } from '../features/types';

interface DashboardSummaryBarProps {
  featureAlerts?: FeatureAlert[];
  systemError?: string | null;
  isAuthError?: boolean;
  onOpenSettings?: () => void;
  featureErrors?: string[];
  isPending?: boolean;
}

/**
 * 画面上部に各機能の警告・異常アラート、取得エラー、および初回読込状態を一覧表示するサマリーバー
 */
export const DashboardSummaryBar: React.FC<DashboardSummaryBarProps> = ({
  featureAlerts = [],
  systemError = null,
  isAuthError = false,
  onOpenSettings,
  featureErrors = [],
  isPending = false,
}) => {
  const hasSystemError = Boolean(systemError);
  const hasFeatureError = featureErrors.length > 0;
  const hasIssues =
    hasSystemError ||
    hasFeatureError ||
    featureAlerts.some((alert) => alert.tone === 'danger');
  const hasWarnings = featureAlerts.length > 0;
  const isAllClear = !isPending && !hasIssues && !hasWarnings;

  // スクロール用ヘルパー
  const scrollToElement = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      // アニメーション効果を付与するために一時的にハイライト
      el.classList.add('ring-2', 'ring-indigo-400');
      setTimeout(() => {
        el.classList.remove('ring-2', 'ring-indigo-400');
      }, 1500);
    }
  };

  return (
    <div
      aria-label="ダッシュボード状況サマリー"
      className="glass-panel rounded-2xl p-3 sm:p-4 border border-slate-800/80 shadow-lg flex flex-wrap items-center gap-2 sm:gap-2.5 text-xs"
    >
      <span className="font-semibold text-slate-300 flex items-center gap-1.5 shrink-0 mr-1">
        <span className="relative flex h-2 w-2">
          <span
            className={`animate-ping absolute inline-flex h-full w-full rounded-full opacity-75 ${
              hasIssues ? 'bg-rose-400' : isPending || hasWarnings ? 'bg-amber-400' : 'bg-emerald-400'
            }`}
          />
          <span
            className={`relative inline-flex rounded-full h-2 w-2 ${
              hasIssues ? 'bg-rose-500' : isPending || hasWarnings ? 'bg-amber-500' : 'bg-emerald-500'
            }`}
          />
        </span>
        <span>状況サマリー:</span>
      </span>

      {isAllClear && (
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-medium shrink-0">
          <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
          <span>異常なし</span>
        </div>
      )}

      {isPending && !hasIssues && !hasWarnings && (
        <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/20 font-medium shrink-0">
          <Loader2 className="w-3.5 h-3.5 motion-safe:animate-spin shrink-0" />
          <span>データ取得中...</span>
        </div>
      )}

      {hasSystemError &&
        (isAuthError && onOpenSettings ? (
          <button
            type="button"
            onClick={onOpenSettings}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 font-semibold shrink-0 transition-all active:scale-95 cursor-pointer"
            title={systemError ?? undefined}
          >
            <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            <span>PAT が無効・期限切れ（設定を開く）</span>
          </button>
        ) : (
          <div
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-300 border border-rose-500/30 font-semibold shrink-0"
            title={systemError ?? undefined}
          >
            <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            <span>{isAuthError ? 'PAT が無効・期限切れ' : 'リポジトリ取得エラー'}</span>
          </div>
        ))}

      {hasFeatureError && (
        <div
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-rose-500/15 text-rose-300 border border-rose-500/30 font-semibold shrink-0"
          title={featureErrors.join('\n')}
        >
          <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
          <span>データ取得エラー: {featureErrors.length}件</span>
        </div>
      )}

      {featureAlerts.map((alert) => (
        <button
          key={alert.id}
          type="button"
          onClick={() => scrollToElement(alert.targetId)}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border transition-all active:scale-95 cursor-pointer ${
            alert.tone === 'danger'
              ? 'bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border-rose-500/30 font-semibold'
              : 'bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border-amber-500/20'
          }`}
          title={`${alert.label}へ移動`}
        >
          {alert.icon}
          <span>{alert.label}</span>
          <ArrowDown className={`w-3.5 h-3.5 opacity-70 ${alert.tone === 'danger' ? 'text-rose-400' : 'text-amber-400'}`} />
        </button>
      ))}
    </div>
  );
};
