import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { ActionsUsageCard } from './ActionsUsageCard';
import type { ActionsUsage, ActionsUsageAccount, ActionsUsageItem } from '../types';

describe('ActionsUsageCard', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-22T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  const mockUsage: ActionsUsage = {
    totalMinutesUsed: 550,
    includedMinutes: 2000,
    usagePercentage: 28,
    breakdown: {
      ubuntu: 550,
      macOS: 0,
      windows: 0,
    },
    lastUpdated: '2026-09-22T00:00:00Z',
    accountName: 'asabon',
    accountType: 'user',
  };

  it('isLoading が true のときはスケルトンを表示すること', () => {
    const { container } = render(<ActionsUsageCard usage={null} isLoading={true} />);
    expect(container.querySelector('.animate-pulse')).toBeInTheDocument();
  });

  it('エラーがある場合は親ヘッダーにバッジが表示され、詳細モードでは最初からエラーメッセージが表示されること', () => {
    render(<ActionsUsageCard usage={null} error="API 取得エラー" />);
    // 親ヘッダーに取得エラーありバッジ
    expect(screen.getByText('取得エラーあり')).toBeInTheDocument();
    // アカウント行に取得エラー表示
    expect(screen.getByText('取得エラー')).toBeInTheDocument();

    // 詳細モード (isCompact=false) では最初からエラー詳細が表示されている
    expect(screen.getByText('使用量を取得できませんでした')).toBeInTheDocument();
    expect(screen.getByText('API 取得エラー')).toBeInTheDocument();

    // ヘッダークリックで折りたためること
    fireEvent.click(screen.getByText('取得エラー'));
    expect(screen.queryByText('使用量を取得できませんでした')).not.toBeInTheDocument();
  });

  it('詳細表示モード（デフォルト）ではアカウントの詳細が最初から展開されること', () => {
    render(<ActionsUsageCard usage={mockUsage} />);

    // タイトルと全体サマリーバッジ
    expect(screen.getByText('Actions Usage')).toBeInTheDocument();
    expect(screen.getByLabelText('全 1 アカウントが目安以下')).toHaveTextContent('1');

    // 詳細モードでは最初から詳細が展開されている
    expect(screen.getByText(/残り無料枠/)).toBeInTheDocument();
    expect(screen.getByText('1,450')).toBeInTheDocument();
    expect(screen.getByText('(枠の 72%)')).toBeInTheDocument();
    expect(screen.getByText(/当月使用量/)).toBeInTheDocument();
    expect(screen.getByText('/ 2,000 分')).toBeInTheDocument();
    expect(screen.getByText('28% 消費')).toBeInTheDocument();
    expect(screen.getByText('Ubuntu (x1)')).toBeInTheDocument();

    // アカウント行をクリックすると折りたたまれること
    fireEvent.click(screen.getByText('個人'));
    expect(screen.queryByText('OS別 実稼働内訳')).not.toBeInTheDocument();
    expect(screen.getByText('残1,450分')).toBeInTheDocument();

    // 再度クリックで展開
    fireEvent.click(screen.getByText('個人'));
    expect(screen.getByText('OS別 実稼働内訳')).toBeInTheDocument();
  });

  it('簡易表示モード（isCompact=true）では正常時親カードが初期折りたたみとなり、親展開で1行表示、個別展開で詳細が表示されること', () => {
    render(<ActionsUsageCard usage={mockUsage} isCompact={true} />);

    // タイトルと全体サマリーバッジ
    expect(screen.getByText('Actions Usage')).toBeInTheDocument();
    expect(screen.getByLabelText('全 1 アカウントが目安以下')).toHaveTextContent('1');

    // 簡易モードでは正常時、親カードは初期折りたたまれている（子カードはまだ見えない）
    expect(screen.queryByText('OS別 実稼働内訳')).not.toBeInTheDocument();
    expect(screen.queryByText(/残り無料枠/)).not.toBeInTheDocument();

    // 1. 最上位（親カード）をクリックして開く
    fireEvent.click(screen.getByText('Actions Usage'));

    // 親展開直後は各アカウントは1行表示（残量バッジが表示され、詳細は折りたたみ）
    expect(screen.getByText('残1,450分')).toBeInTheDocument();
    expect(screen.getByText('(72%)')).toBeInTheDocument();
    expect(screen.queryByText('OS別 実稼働内訳')).not.toBeInTheDocument();
    expect(screen.queryByText(/残り無料枠/)).not.toBeInTheDocument();

    // 2. 個別アカウント行をクリックして詳細を展開
    fireEvent.click(screen.getByText('個人'));
    expect(screen.getByText(/残り無料枠/)).toBeInTheDocument();
    expect(screen.getByText('1,450')).toBeInTheDocument();
    expect(screen.getByText('OS別 実稼働内訳')).toBeInTheDocument();
  });

  it('残り枠が200分未満の場合に目安越えバッジおよび警告色（text-rose-400）が適用されること', () => {
    const criticalUsage: ActionsUsage = {
      accountName: 'critical-user',
      accountType: 'user',
      totalMinutesUsed: 1900,
      includedMinutes: 2000,
      usagePercentage: 95,
      breakdown: {
        ubuntu: 1900,
        macOS: 0,
        windows: 0,
      },
      lastUpdated: '2026-09-22T00:00:00Z',
    };

    render(<ActionsUsageCard usage={criticalUsage} />);
    // 親ヘッダーのサマリーバッジ（1アカウント超過なので赤色の 1）
    const overBadge = screen.getByLabelText('1 アカウントが目安超過（残り僅か・ハイペース）');
    expect(overBadge).toHaveTextContent('1');
    expect(overBadge).toHaveClass('text-rose-300');

    const remainingNumber = screen.getByText('100');
    expect(remainingNumber).toHaveClass('text-rose-400');
    expect(screen.getAllByText('残り僅か').length).toBeGreaterThanOrEqual(1);
  });

  it('複数アカウント（個人＋Org）がある場合に両方のアカウントが並列レンダリングされること', () => {
    const accounts: ActionsUsageAccount[] = [
      { name: 'asabon', type: 'user' },
      { name: 'asabon-lab', type: 'org' },
    ];

    const orgUsage: ActionsUsage = {
      totalMinutesUsed: 687,
      includedMinutes: 3000,
      usagePercentage: 23,
      breakdown: { ubuntu: 687, macOS: 0, windows: 0 },
      lastUpdated: '2026-09-22T00:00:00Z',
      accountName: 'asabon-lab',
      accountType: 'org',
    };

    const usageMap: Record<string, ActionsUsageItem> = {
      asabon: { usage: mockUsage, error: null },
      'asabon-lab': { usage: orgUsage, error: null },
    };

    render(
      <ActionsUsageCard
        accounts={accounts}
        usageMap={usageMap}
      />
    );

    // 両方のアカウント名が表示されていること
    expect(screen.getByText('asabon')).toBeInTheDocument();
    expect(screen.getByText('asabon-lab')).toBeInTheDocument();

    // 両方のアカウント種別バッジが表示されていること
    expect(screen.getByText('個人')).toBeInTheDocument();
    expect(screen.getByText('Org')).toBeInTheDocument();

    // 詳細モードなので両方の数値が展開されていること
    expect(screen.getByText('1,450')).toBeInTheDocument();
    expect(screen.getByText('2,313')).toBeInTheDocument();

    // 全体サマリーバッジ
    expect(screen.getByLabelText('全 2 アカウントが目安以下')).toHaveTextContent('2');
  });

  it('複数アカウントのうち一方でエラーが発生しても、もう一方のアカウントは正常に表示されエラーメッセージが展開されること', () => {
    const accounts: ActionsUsageAccount[] = [
      { name: 'asabon', type: 'user' },
      { name: 'asabon-lab', type: 'org' },
    ];

    const usageMap: Record<string, ActionsUsageItem> = {
      asabon: { usage: mockUsage, error: null },
      'asabon-lab': { usage: null, error: 'Organization の権限がありません' },
    };

    render(
      <ActionsUsageCard
        accounts={accounts}
        usageMap={usageMap}
      />
    );

    // 親ヘッダーに取得エラーあり
    expect(screen.getByText('取得エラーあり')).toBeInTheDocument();

    // 正常な側
    expect(screen.getByText('asabon')).toBeInTheDocument();
    expect(screen.getByText('1,450')).toBeInTheDocument();

    // エラー側
    expect(screen.getByText('asabon-lab')).toBeInTheDocument();
    expect(screen.getByText('取得エラー')).toBeInTheDocument();
    expect(screen.getByText('Organization の権限がありません')).toBeInTheDocument();
  });

  it('複数アカウント時、一方のアカウントだけを独立して開閉できること', () => {
    const accounts: ActionsUsageAccount[] = [
      { name: 'asabon', type: 'user' },
      { name: 'asabon-lab', type: 'org' },
    ];

    const orgUsage: ActionsUsage = {
      totalMinutesUsed: 687,
      includedMinutes: 3000,
      usagePercentage: 23,
      breakdown: { ubuntu: 687, macOS: 0, windows: 0 },
      lastUpdated: '2026-09-22T00:00:00Z',
      accountName: 'asabon-lab',
      accountType: 'org',
    };

    const usageMap: Record<string, ActionsUsageItem> = {
      asabon: { usage: mockUsage, error: null },
      'asabon-lab': { usage: orgUsage, error: null },
    };

    render(
      <ActionsUsageCard
        accounts={accounts}
        usageMap={usageMap}
      />
    );

    // 詳細モード初期状態: 両方展開されている
    expect(screen.getByText('1,450')).toBeInTheDocument();
    expect(screen.getByText('2,313')).toBeInTheDocument();

    // Org 側だけ折りたたむ
    fireEvent.click(screen.getByText('Org'));

    // 個人側は展開のまま（「1,450」が存在）、Org 側は折りたたまれる（「2,313」は非表示）
    expect(screen.getByText('1,450')).toBeInTheDocument();
    expect(screen.queryByText('2,313')).not.toBeInTheDocument();
    expect(screen.getByText('残2,313分')).toBeInTheDocument();

    // Org 側を再度クリックして展開する
    fireEvent.click(screen.getByText('Org'));
    expect(screen.getByText('1,450')).toBeInTheDocument();
    expect(screen.getByText('2,313')).toBeInTheDocument();
  });

  it('表示モード（isCompact: true <--> false）の切り替えで開閉状態が連動すること', () => {
    const accounts: ActionsUsageAccount[] = [
      { name: 'safe-user', type: 'user' },
      { name: 'critical-org', type: 'org' },
    ];

    const safeUsage: ActionsUsage = {
      accountName: 'safe-user',
      accountType: 'user',
      totalMinutesUsed: 200,
      includedMinutes: 2000,
      usagePercentage: 10,
      breakdown: { ubuntu: 200, macOS: 0, windows: 0 },
      lastUpdated: '2026-09-22T00:00:00Z',
    };

    const criticalUsage: ActionsUsage = {
      accountName: 'critical-org',
      accountType: 'org',
      totalMinutesUsed: 1900,
      includedMinutes: 2000,
      usagePercentage: 95,
      breakdown: { ubuntu: 1900, macOS: 0, windows: 0 },
      lastUpdated: '2026-09-22T00:00:00Z',
    };

    const usageMap: Record<string, ActionsUsageItem> = {
      'safe-user': { usage: safeUsage, error: null },
      'critical-org': { usage: criticalUsage, error: null },
    };

    // 1. 簡易表示モードでレンダー
    const { rerender } = render(
      <ActionsUsageCard
        accounts={accounts}
        usageMap={usageMap}
        isCompact={true}
      />
    );

    // 簡易モードでは親カードが初期折りたたまれている
    expect(screen.queryByText('1,800')).not.toBeInTheDocument();
    expect(screen.queryByText('100')).not.toBeInTheDocument();

    // 親カードをクリックして開くと、各アカウントが1行要約表示される（詳細は折りたたみ）
    fireEvent.click(screen.getByText('Actions Usage'));
    expect(screen.getByText('残1,800分')).toBeInTheDocument();
    expect(screen.getByText('残100分')).toBeInTheDocument();
    expect(screen.queryByText('1,800')).not.toBeInTheDocument();

    // 2. 詳細表示モードへ切り替え
    rerender(
      <ActionsUsageCard
        accounts={accounts}
        usageMap={usageMap}
        isCompact={false}
      />
    );

    // 詳細モードでは両方のアカウント詳細が全開になる
    expect(screen.getByText('1,800')).toBeInTheDocument();
    expect(screen.getByText('100')).toBeInTheDocument();
  });

  describe('サマリーバッジの判定ロジック', () => {
    it('全アカウントが目安内の場合はアイコン＋件数（緑色）と aria-label/title を表示すること', () => {
      const accounts: ActionsUsageAccount[] = [
        { name: 'asabon', type: 'user' },
      ];
      const usageMap: Record<string, ActionsUsageItem> = {
        asabon: { usage: mockUsage, error: null },
      };

      render(<ActionsUsageCard accounts={accounts} usageMap={usageMap} />);
      const badge = screen.getByRole('img', { name: '全 1 アカウントが目安以下' });
      expect(badge).toBeInTheDocument();
      expect(badge).toHaveTextContent('1');
      expect(badge).toHaveAttribute('title', '全 1 アカウントが目安以下');
      expect(badge).toHaveClass('text-emerald-400');
    });

    it('複数アカウントのうち一部がペース注意・一部が目安内の場合は黄色「1」と緑色「1」をそれぞれ aria-label 付きで表示すること', () => {
      const accounts: ActionsUsageAccount[] = [
        { name: 'safe-user', type: 'user' },
        { name: 'near-user', type: 'user' },
      ];
      const nearUsage: ActionsUsage = {
        accountName: 'near-user',
        accountType: 'user',
        totalMinutesUsed: 1720,
        includedMinutes: 2000,
        usagePercentage: 86,
        breakdown: { ubuntu: 1720, macOS: 0, windows: 0 },
        lastUpdated: '2026-09-22T00:00:00Z',
      };
      const usageMap: Record<string, ActionsUsageItem> = {
        'safe-user': { usage: mockUsage, error: null },
        'near-user': { usage: nearUsage, error: null },
      };

      render(<ActionsUsageCard accounts={accounts} usageMap={usageMap} />);
      const nearBadge = screen.getByRole('img', { name: '1 アカウントがやや速い' });
      const underBadge = screen.getByRole('img', { name: '1 アカウントが目安以下' });
      expect(nearBadge).toHaveTextContent('1');
      expect(nearBadge).toHaveAttribute('title', '1 アカウントがやや速い');
      expect(nearBadge).toHaveClass('text-amber-300');
      expect(underBadge).toHaveTextContent('1');
      expect(underBadge).toHaveAttribute('title', '1 アカウントが目安以下');
      expect(underBadge).toHaveClass('text-emerald-400');
    });

    it('全アカウントが超過している場合は赤色「2」と超過用 aria-label/title を表示すること', () => {
      const accounts: ActionsUsageAccount[] = [
        { name: 'over-user-1', type: 'user' },
        { name: 'over-user-2', type: 'user' },
      ];
      const overUsage1: ActionsUsage = {
        accountName: 'over-user-1',
        accountType: 'user',
        totalMinutesUsed: 1950,
        includedMinutes: 2000,
        usagePercentage: 98,
        breakdown: { ubuntu: 1950, macOS: 0, windows: 0 },
        lastUpdated: '2026-09-22T00:00:00Z',
      };
      const overUsage2: ActionsUsage = {
        accountName: 'over-user-2',
        accountType: 'user',
        totalMinutesUsed: 1900,
        includedMinutes: 2000,
        usagePercentage: 95,
        breakdown: { ubuntu: 1900, macOS: 0, windows: 0 },
        lastUpdated: '2026-09-22T00:00:00Z',
      };
      const usageMap: Record<string, ActionsUsageItem> = {
        'over-user-1': { usage: overUsage1, error: null },
        'over-user-2': { usage: overUsage2, error: null },
      };

      render(<ActionsUsageCard accounts={accounts} usageMap={usageMap} />);
      const badge = screen.getByRole('img', {
        name: '2 アカウントが目安超過（残り僅か・ハイペース）',
      });
      expect(badge).toBeInTheDocument();
      expect(badge).toHaveTextContent('2');
      expect(badge).toHaveAttribute('title', '2 アカウントが目安超過（残り僅か・ハイペース）');
      expect(badge).toHaveClass('text-rose-300');
    });

    it('取得エラーがあるアカウントと正常アカウントが混在する場合、取得エラーありと正常件数の両方が表示されること', () => {
      const accounts: ActionsUsageAccount[] = [
        { name: 'asabon', type: 'user' },
        { name: 'broken-org', type: 'org' },
      ];
      const usageMap: Record<string, ActionsUsageItem> = {
        asabon: { usage: mockUsage, error: null },
        'broken-org': { usage: null, error: '権限がありません' },
      };

      render(<ActionsUsageCard accounts={accounts} usageMap={usageMap} />);
      const errorBadge = screen.getByLabelText('取得エラーが発生しているアカウントがあります');
      expect(errorBadge).toHaveTextContent('取得エラーあり');
      expect(errorBadge).toHaveClass('text-rose-300');
      expect(screen.getByLabelText('1 アカウントが目安以下')).toHaveTextContent('1');
    });

    it('親カードの折りたたみ・展開に関わらずサマリーバッジが親ヘッダーに表示され続けること', () => {
      const accounts: ActionsUsageAccount[] = [
        { name: 'asabon', type: 'user' },
      ];
      const usageMap: Record<string, ActionsUsageItem> = {
        asabon: { usage: mockUsage, error: null },
      };

      render(<ActionsUsageCard accounts={accounts} usageMap={usageMap} />);

      // 展開状態（デフォルト）
      expect(screen.getByLabelText('全 1 アカウントが目安以下')).toHaveTextContent('1');
      expect(screen.getByText('asabon')).toBeInTheDocument();

      // 親ヘッダーをクリックして折りたたむ
      fireEvent.click(screen.getByText('Actions Usage'));

      // 折りたたみ状態でもサマリーバッジは表示され、子カード一覧は非表示
      expect(screen.getByLabelText('全 1 アカウントが目安以下')).toHaveTextContent('1');
      expect(screen.queryByText('asabon')).not.toBeInTheDocument();
    });
  });

  describe('aggregationMode 表示', () => {
    it('private-only モードのとき「Public 除外」バッジと除外された Public 分の注記が表示されること', () => {
      const usage: ActionsUsage = {
        ...mockUsage,
        aggregationMode: 'private-only',
        grossTotalMinutesUsed: 950,
        publicMinutesExcluded: 400,
      };
      render(<ActionsUsageCard usage={usage} />);

      const badge = screen.getByText('Public 除外');
      expect(badge).toBeInTheDocument();
      expect(badge).toHaveAttribute(
        'title',
        expect.stringContaining('確認できた Public リポジトリの無料実行時間を除外')
      );
      expect(screen.getByText(/除外された Public 分: 400 分/)).toBeInTheDocument();
      expect(screen.getByText(/総計: 950 分/)).toBeInTheDocument();
    });

    it('gross-fallback モードのとき「Public 含む」バッジとフォールバック注記が表示されること', () => {
      const usage: ActionsUsage = {
        ...mockUsage,
        aggregationMode: 'gross-fallback',
      };
      render(<ActionsUsageCard usage={usage} />);

      expect(screen.getByText('Public 含む')).toBeInTheDocument();
      expect(
        screen.getByText(
          /詳細明細またはリポジトリの公開設定を取得できないため、Public リポジトリの稼働時間も含まれています。/
        )
      ).toBeInTheDocument();
    });
  });
});
