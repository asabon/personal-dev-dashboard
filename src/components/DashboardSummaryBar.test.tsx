import { render, screen, fireEvent } from '@testing-library/react';
import { describe, it, expect, vi } from 'vitest';
import { DashboardSummaryBar } from './DashboardSummaryBar';

describe('DashboardSummaryBar', () => {
  it('renders "異常なし" when there are no alerts', () => {
    render(<DashboardSummaryBar />);

    expect(screen.getByText('異常なし')).toBeDefined();
  });

  it('renders feature alerts and scrolls to the feature card', () => {
    const scrollIntoViewMock = vi.fn();
    const dummyEl = document.createElement('div');
    dummyEl.id = 'actions-usage-section';
    dummyEl.scrollIntoView = scrollIntoViewMock;
    document.body.appendChild(dummyEl);

    render(
      <DashboardSummaryBar
        featureAlerts={[{
          id: 'actions-usage-low',
          label: 'Actions 残10% (my-org)',
          targetId: 'actions-usage-section',
          icon: <span>R</span>,
          tone: 'warning',
        }]}
      />
    );

    expect(screen.queryByText('異常なし')).toBeNull();
    expect(screen.getByText('Actions 残10% (my-org)')).toBeDefined();
    fireEvent.click(screen.getByText('Actions 残10% (my-org)'));
    expect(scrollIntoViewMock).toHaveBeenCalled();
    document.body.removeChild(dummyEl);
  });

  it('renders danger feature alert without showing "異常なし"', () => {
    render(
      <DashboardSummaryBar
        featureAlerts={[{
          id: 'self-hosted-runners-offline',
          label: 'Runner 停止: 1台',
          targetId: 'runners-section',
          icon: <span>!</span>,
          tone: 'danger',
        }]}
      />
    );

    expect(screen.queryByText('異常なし')).toBeNull();
    expect(screen.getByText('Runner 停止: 1台')).toBeInTheDocument();
  });

  it('renders repository fetch error without showing "異常なし" when systemError is set', () => {
    render(<DashboardSummaryBar systemError="リポジトリ取得エラー (500)" />);

    expect(screen.queryByText('異常なし')).toBeNull();
    expect(screen.getByText('リポジトリ取得エラー')).toBeInTheDocument();
  });

  it('renders pending status without showing "異常なし" while initial data is loading', () => {
    render(<DashboardSummaryBar isPending={true} />);

    expect(screen.queryByText('異常なし')).toBeNull();
    expect(screen.getByText('データ取得中...')).toBeInTheDocument();
  });

  it('renders feature error badge without showing "異常なし" when featureErrors is non-empty', () => {
    render(<DashboardSummaryBar featureErrors={['Actions 使用量の取得に失敗']} />);

    expect(screen.queryByText('異常なし')).toBeNull();
    expect(screen.getByText('データ取得エラー: 1件')).toBeInTheDocument();
  });

  it('renders clickable PAT error badge when isAuthError is true and onOpenSettings is provided', () => {
    const onOpenSettings = vi.fn();
    render(
      <DashboardSummaryBar
        systemError="トークンが無効または有効期限切れです。設定（⚙️）から PAT を更新してください。"
        isAuthError={true}
        onOpenSettings={onOpenSettings}
      />
    );

    expect(screen.queryByText('異常なし')).toBeNull();
    expect(screen.queryByText('リポジトリ取得エラー')).toBeNull();
    const button = screen.getByRole('button', { name: 'PAT が無効・期限切れ（設定を開く）' });
    fireEvent.click(button);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });
});
