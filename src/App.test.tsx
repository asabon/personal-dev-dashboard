import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { App } from './App';

describe('App Demo Mode (?demo=true)', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-25T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    // location を復元
    Object.defineProperty(window, 'location', {
      value: originalLocation,
      writable: true,
    });
  });

  it('URL に ?demo=true がある場合、オンボーディングを出さずデモバナーとモックデータを表示すること', () => {
    delete (window as any).location;
    window.location = {
      ...originalLocation,
      search: '?demo=true',
    } as any;

    render(<App />);

    // デモバナーが表示されること
    expect(screen.getByText(/デモモード表示中:/)).toBeInTheDocument();

    // 通常のオンボーディングモーダル（「初期設定」「Personal Access Token を入力」）が表示されないこと
    expect(screen.queryByText('Personal Access Token を入力')).not.toBeInTheDocument();

    // デモ用 Actions 使用量が個人・Orgの両方同時に表示されること
    expect(screen.getByText('demo-developer')).toBeInTheDocument();
    expect(screen.getByText('demo-org')).toBeInTheDocument();
    expect(screen.getByLabelText('全 2 アカウントが目安以下')).toHaveTextContent('2');
    expect(screen.getByText('Self-hosted Runners')).toBeInTheDocument();
    // 削除された Actions Status / Open PRs は表示されないこと
    expect(screen.queryByText('Actions Status')).not.toBeInTheDocument();
    expect(screen.queryByText('Open PRs')).not.toBeInTheDocument();
  });

  it('通常アクセス（demoパラメータなし & PAT未設定）の場合はオンボーディングモーダルが表示されること', () => {
    delete (window as any).location;
    window.location = {
      ...originalLocation,
      search: '',
    } as any;

    render(<App />);

    // オンボーディングモーダルの開始ボタンが表示されること
    expect(screen.getByText('ダッシュボードを開始')).toBeInTheDocument();
  });

  it('表示モード（簡易 / 詳細）の切り替えトグルが正しく動作すること', async () => {
    delete (window as any).location;
    window.location = {
      ...originalLocation,
      search: '?demo=true',
    } as any;

    window.innerWidth = 1200;

    render(<App />);

    // トグルボタンの取得
    const toggleBtn = screen.getByRole('button', { name: /詳細表示に切り替え|簡易表示に切り替え/ });
    expect(toggleBtn).toBeInTheDocument();

    fireEvent.click(toggleBtn);
    expect(localStorage.getItem('dashboard_view_mode')).toBe('compact');

    fireEvent.click(toggleBtn);
    expect(localStorage.getItem('dashboard_view_mode')).toBe('expanded');
  });
});

describe('App Debug Mode (?debug=true)', () => {
  const originalLocation = window.location;

  beforeEach(() => {
    localStorage.clear();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-09-25T12:00:00Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
    Object.defineProperty(window, 'location', {
      value: originalLocation,
      writable: true,
    });
  });

  it('URL に ?debug=true がある場合、オンボーディングを出さずデバッグバーを表示し、デモバナーは非表示であること', () => {
    delete (window as any).location;
    window.location = {
      ...originalLocation,
      search: '?debug=true',
    } as any;

    render(<App />);

    // デバッグバーが表示されること
    expect(screen.getByTestId('debug-bar')).toBeInTheDocument();
    expect(screen.getByText('DEBUG MODE')).toBeInTheDocument();

    // デモバナーは表示されないこと
    expect(screen.queryByText(/デモモード表示中:/)).not.toBeInTheDocument();

    // オンボーディングモーダルが表示されないこと
    expect(screen.queryByText('Personal Access Token を入力')).not.toBeInTheDocument();
  });

  it('一括プリセットで「障害・枯渇 (Critical)」を選択すると、カード・アラートがクリティカル状態に切り替わること', () => {
    delete (window as any).location;
    window.location = {
      ...originalLocation,
      search: '?debug=true',
    } as any;

    render(<App />);

    // Critical プリセットをクリック
    const criticalButton = screen.getByRole('button', { name: '障害・枯渇 (Critical)' });
    fireEvent.click(criticalButton);

    // アラートサマリーに Critical アラートが表示されること (Actions 残0% など)
    expect(screen.getByText(/Actions 残0%/)).toBeInTheDocument();
    expect(screen.getByText(/Runner 停止:/)).toBeInTheDocument();
  });

  it('個別セレクタで Actions Usage を「警告域 (85%)」に切り替えるとアラートが反映されること', () => {
    delete (window as any).location;
    window.location = {
      ...originalLocation,
      search: '?debug=true',
    } as any;

    render(<App />);

    const actionsSelect = screen.getByLabelText(/Actions Usage の詳細状態/i);
    fireEvent.change(actionsSelect, { target: { value: 'warning' } });

    // 残15% 警告が表示されること
    expect(screen.getByText(/Actions 残15%/)).toBeInTheDocument();
  });

  it('個別セレクタで Actions Usage を「読込中 (Loading)」に切り替えるとサマリーにデータ取得中が表示されること', () => {
    delete (window as any).location;
    window.location = {
      ...originalLocation,
      search: '?debug=true',
    } as any;

    render(<App />);

    const categorySelect = screen.getByLabelText(/Actions Usage の状態種別/i);
    fireEvent.change(categorySelect, { target: { value: '異常・エラー' } });

    const detailSelect = screen.getByLabelText(/Actions Usage の詳細状態/i);
    fireEvent.change(detailSelect, { target: { value: 'loading' } });

    expect(screen.queryByText('異常なし')).not.toBeInTheDocument();
    expect(screen.getByText('データ取得中...')).toBeInTheDocument();
  });
});

describe('App Auth Error (401)', () => {
  const originalLocation = window.location;
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
    Object.defineProperty(window, 'location', {
      value: originalLocation,
      writable: true,
    });
    vi.restoreAllMocks();
  });

  it('所有リポジトリ取得が 401 の場合、外部リポジトリや Feature への後続リクエストを抑止し分かりやすいメッセージを表示すること', async () => {
    delete (window as any).location;
    window.location = {
      ...originalLocation,
      search: '',
    } as any;

    localStorage.setItem(
      'personal_dev_dashboard_settings',
      JSON.stringify({
        pat: 'ghp_EXPIRED_TOKEN',
        username: 'asabon',
        repositories: ['asabon-lab/TenDrop', 'asabon-lab/IntervalTimer'],
        refreshIntervalSec: 0,
        monitoredOrgs: [],
        features: {
          'actions-usage': { enabled: true, options: {} },
          'self-hosted-runners': { enabled: true, options: {} },
        },
      })
    );

    const fetchMock = vi.fn(async () => new Response('', { status: 401 }));
    globalThis.fetch = fetchMock;

    render(<App />);

    const authButton = await screen.findByRole('button', {
      name: 'PAT が無効・期限切れ（設定を開く）',
    });
    expect(authButton).toBeInTheDocument();
    expect(screen.queryByText(/データ取得エラー:/)).not.toBeInTheDocument();
    expect(screen.queryByText('データ取得中...')).not.toBeInTheDocument();
    // グローバルバナーにのみ 1 回表示され、各 Feature カードには重複表示されないこと
    expect(
      screen.getAllByText(
        'トークンが無効または有効期限切れです。設定（⚙️）から PAT を更新してください。'
      )
    ).toHaveLength(1);
    // 外部リポジトリ 2 件や Feature API へは追加リクエストを送らず、初回 GraphQL の 1 回のみ
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // バッジをクリックすると設定モーダルが開く
    fireEvent.click(authButton);
    expect(screen.getByText('ダッシュボード設定')).toBeInTheDocument();
  });
});
