import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { getSessionToken, invalidateBootstrapDedup, portalApi, readPublicBootstrapCache } from './api/client.ts';
import { DrawerMenu } from './components/DrawerMenu.tsx';
import { StorefrontFooter } from './components/StorefrontFooter.tsx';
import { TopBar } from './components/TopBar.tsx';
import { BUYER_DEPOSIT_TIERS, defaultPageForRole, DEPOSIT_TIERS, THEME_PRESETS } from './data/constants.ts';
import { BuyerOrdersView, BuyerStoreView, BuyerVerifyView, BuyerWalletView } from './pages/BuyerPages.tsx';
import type { NavPage, PendingPurchaseIntent, PortalBootstrapPayload, PortalRole, ThemeId } from './types/portal.ts';

const loadAdmin = () => import('./pages/AdminPages.tsx');
const loadSeller = () => import('./pages/SellerPages.tsx');

const LoginPage = lazy(() => import('./pages/LoginPage.tsx').then((m) => ({ default: m.LoginPage })));
const ProfilePage = lazy(() => import('./pages/ProfilePage.tsx').then((m) => ({ default: m.ProfilePage })));
const AdminOverviewView = lazy(() => loadAdmin().then((m) => ({ default: m.AdminOverviewView })));
const AdminAccountsView = lazy(() => loadAdmin().then((m) => ({ default: m.AdminAccountsView })));
const AdminCatalogView = lazy(() => loadAdmin().then((m) => ({ default: m.AdminCatalogView })));
const AdminDepositsView = lazy(() => loadAdmin().then((m) => ({ default: m.AdminDepositsView })));
const AdminKeysView = lazy(() => loadAdmin().then((m) => ({ default: m.AdminKeysView })));
const AdminSettingsView = lazy(() => loadAdmin().then((m) => ({ default: m.AdminSettingsView })));
const AddBalanceView = lazy(() => loadSeller().then((m) => ({ default: m.AddBalanceView })));
const ApiAccessView = lazy(() => loadSeller().then((m) => ({ default: m.ApiAccessView })));
const DashboardView = lazy(() => loadSeller().then((m) => ({ default: m.DashboardView })));
const KeyGeneratorView = lazy(() => loadSeller().then((m) => ({ default: m.KeyGeneratorView })));
const KeyHistoryView = lazy(() => loadSeller().then((m) => ({ default: m.KeyHistoryView })));
const ShopBotView = lazy(() => loadSeller().then((m) => ({ default: m.ShopBotView })));
const SubSellersView = lazy(() => loadSeller().then((m) => ({ default: m.SubSellersView })));
const TransactionsView = lazy(() => loadSeller().then((m) => ({ default: m.TransactionsView })));

interface ToastState {
  kind: 'success' | 'error' | 'info';
  message: string;
}

const EMPTY_BOOTSTRAP: PortalBootstrapPayload = {
  user: null,
  roleView: 'buyer',
  products: [],
  keys: [],
  activities: [],
  deposits: [],
  accounts: [],
  buyerOrders: [],
  shopBot: {
    botUsername: '@MontageShopBot',
    botToken: '',
    enabled: false,
    notifyOnKeyMint: true,
    notifyOnDeposit: true,
    notifyOnLowBalance: true,
    lowBalanceThresholdUsd: 2,
    welcomeMessage: ''
  },
  system: {
    brandName: 'MONTAGE CORPORATION',
    apiBaseUrl: '',
    usdtToInrRate: 90,
    allowBuyerSelfHwidReset: true,
    maintenanceMode: false
  },
  depositTiers: DEPOSIT_TIERS
};

function buildInitialBootstrap(): PortalBootstrapPayload {
  const cached = typeof window !== 'undefined' ? readPublicBootstrapCache() : null;
  if (!cached) return EMPTY_BOOTSTRAP;
  return {
    ...EMPTY_BOOTSTRAP,
    products: Array.isArray(cached.products) ? cached.products : [],
    system: cached.system ? { ...EMPTY_BOOTSTRAP.system, ...cached.system } : EMPTY_BOOTSTRAP.system,
    razorpay: cached.razorpay ?? EMPTY_BOOTSTRAP.razorpay,
    depositTiers: Array.isArray(cached.depositTiers) && cached.depositTiers.length > 0 ? cached.depositTiers : DEPOSIT_TIERS
  };
}

export const App: React.FC = () => {
  const [data, setData] = useState<PortalBootstrapPayload>(() => buildInitialBootstrap());
  const [theme, setTheme] = useState<ThemeId>(() => {
    try {
      return (window.localStorage.getItem('montage_theme') as ThemeId) || 'steel-cyan';
    } catch {
      return 'steel-cyan';
    }
  });
  const [roleView, setRoleView] = useState<PortalRole>('buyer');
  const [activePage, setActivePage] = useState<NavPage>('buyer-store');
  const [authScreen, setAuthScreen] = useState(false);
  const [pendingPurchase, setPendingPurchase] = useState<PendingPurchaseIntent | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [loading, setLoading] = useState<boolean>(() => {
    if (typeof window === 'undefined') return true;
    const cached = readPublicBootstrapCache();
    return !(cached && Array.isArray(cached.products) && cached.products.length > 0 && !getSessionToken());
  });
  const [toast, setToast] = useState<ToastState | null>(null);
  const bootstrapSeqRef = useRef(0);

  const notify = useCallback((kind: ToastState['kind'], message: string) => {
    setToast({ kind, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3200);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const preset = THEME_PRESETS.find((t) => t.id === theme) ?? THEME_PRESETS[0];
    if (!preset) return;
    const root = document.documentElement;
    root.style.setProperty('--accent', preset.accent);
    root.style.setProperty('--accent-strong', preset.accentStrong);
    root.style.setProperty('--grid-color', preset.gridColor);
    root.style.setProperty('--glow-color', preset.glowColor);
    try {
      window.localStorage.setItem('montage_theme', theme);
    } catch {}
  }, [theme]);

  const refreshPortal = useCallback(
    async (keepView = true, fresh = false): Promise<boolean> => {
      const seq = ++bootstrapSeqRef.current;
      try {
        const payload = await portalApi.fetchBootstrap(fresh);
        if (seq !== bootstrapSeqRef.current) {
          return false;
        }
        setData(payload);
        if (!keepView) {
          if (payload.user) {
            const nextRole = payload.user.role;
            setRoleView(nextRole);
            setActivePage(defaultPageForRole(nextRole));
          } else {
            setRoleView('buyer');
            setActivePage('buyer-store');
          }
        }
        return true;
      } catch (err) {
        notify('error', err instanceof Error ? err.message : 'Failed to load portal data');
        return false;
      } finally {
        setLoading(false);
      }
    },
    [notify]
  );

  useEffect(() => {
    void refreshPortal(false);
  }, [refreshPortal]);

  const openLoginWithIntent = useCallback((intent?: PendingPurchaseIntent) => {
    if (intent) setPendingPurchase(intent);
    setAuthScreen(true);
  }, []);

  const handleAuthSuccess = useCallback(
    async (role: PortalRole, label: string) => {
      setAuthScreen(false);
      await refreshPortal(false);
      if (pendingPurchase) {
        setRoleView('buyer');
        setActivePage('buyer-store');
      } else {
        setRoleView(role);
        setActivePage(defaultPageForRole(role));
      }
      notify('success', `Signed in as @${label}`);
    },
    [pendingPurchase, refreshPortal, notify]
  );

  const handleLogin = async (username: string, password: string) => {
    try {
      const res = await portalApi.login(username, password);
      await handleAuthSuccess(res.role, username);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Sign in failed');
    }
  };

  const handleRegisterBuyer = async (payload: { username: string; email: string; password: string }) => {
    try {
      const res = await portalApi.registerBuyer(payload);
      await handleAuthSuccess(res.role, payload.username);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Registration failed');
    }
  };

  const handleLogout = async () => {
    await portalApi.logout();
    invalidateBootstrapDedup();
    setPendingPurchase(null);
    setAuthScreen(false);
    setData((prev) => ({ ...prev, user: null }));
    setRoleView('buyer');
    setActivePage('buyer-store');
    await refreshPortal(false);
  };

  const currentUser = data.user;
  const hasSession = Boolean(currentUser && getSessionToken());
  const waitingForSession = loading && Boolean(getSessionToken()) && !currentUser;

  const navigatePortal = useCallback(
    (page: NavPage) => {
      if (page.startsWith('admin-') && currentUser && currentUser.role === 'owner') {
        setRoleView('owner');
      } else if (
        page === 'dashboard' ||
        page === 'add-balance' ||
        page === 'key-generator' ||
        page === 'key-history' ||
        page === 'transactions' ||
        page === 'sub-sellers' ||
        page === 'shop-bot' ||
        page === 'api-access'
      ) {
        if (currentUser && currentUser.role !== 'buyer') {
          setRoleView('reseller');
        }
      } else if (
        page === 'buyer-store' ||
        page === 'buyer-wallet' ||
        page === 'buyer-verify' ||
        page === 'buyer-orders'
      ) {
        setRoleView('buyer');
      }
      setActivePage(page);
    },
    [currentUser]
  );

  if (authScreen && !hasSession) {
    return (
      <div className="mc-shell">
        <Suspense fallback={<div className="workspace"><div className="cyber-frame skeleton-card" style={{ maxWidth: 420, margin: '48px auto', minHeight: 220 }}><div className="skeleton-line w60" /><div className="skeleton-line w80" /></div></div>}>
          <LoginPage
            needsOwnerSetup={Boolean(data.needsOwnerSetup)}
            pendingSummary={pendingPurchase?.summary}
            onLogin={handleLogin}
            onRegisterBuyer={handleRegisterBuyer}
            onSetupOwner={async (payload) => {
              try {
                await portalApi.setupOwner(payload);
                notify('success', 'Root Owner initialized');
                return true;
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Setup failed');
                return false;
              }
            }}
            onBackToShowcase={() => setAuthScreen(false)}
          />
        </Suspense>
        {toast && <div className={`toast-banner ${toast.kind}`}>{toast.message}</div>}
      </div>
    );
  }

  const effectiveRoleView: PortalRole = hasSession ? roleView : 'buyer';
  const pendingDeposits = data.deposits.filter((d) => d.status === 'PENDING').length;
  const pendingOrders = data.buyerOrders.filter((o) => o.status === 'PENDING').length;

  return (
    <div className="mc-shell">
      <TopBar
        roleView={effectiveRoleView}
        actualRole={currentUser?.role}
        username={currentUser?.username}
        balanceUsd={currentUser?.balanceUsd ?? 0}
        supplierBalance={currentUser?.role === 'owner' ? data.supplierBalance : undefined}
        activeTheme={theme}
        alerts={data.activities.slice(0, 6).map((a) => ({ id: a.id, title: a.title, detail: a.details }))}
        onNavigate={(page) => {
          if (!hasSession && (page === 'buyer-orders' || page === 'buyer-wallet')) {
            openLoginWithIntent();
            return;
          }
          navigatePortal(page);
        }}
        onRequireLogin={() => openLoginWithIntent()}
        onSelectTheme={setTheme}
        onOpenMenu={() => setMenuOpen(true)}
      />

      <DrawerMenu
        open={menuOpen}
        isAuthenticated={hasSession}
        actualRole={currentUser?.role ?? 'buyer'}
        roleView={effectiveRoleView}
        activePage={activePage}
        permissions={currentUser?.permissions}
        pendingDepositsCount={pendingDeposits + pendingOrders}
        onSelectPage={navigatePortal}
        onSwitchRoleView={(next) => {
          setRoleView(next);
          setActivePage(defaultPageForRole(next));
        }}
        onRequireLogin={() => openLoginWithIntent()}
        onClose={() => setMenuOpen(false)}
        onLogout={handleLogout}
      />

      <main className="workspace">
        <Suspense
          fallback={
            <div className="cyber-frame skeleton-card" style={{ minHeight: 160 }}>
              <div className="skeleton-line w40" />
              <div className="skeleton-line w80" />
              <div className="skeleton-line w60" />
            </div>
          }
        >
        {waitingForSession ? (
          <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}>
            {[1, 2, 3, 4].map((idx) => (
              <div key={idx} className="cyber-frame skeleton-card" style={{ minHeight: 112 }}>
                <div className="skeleton-line w60" />
                <div className="skeleton-line w80" />
              </div>
            ))}
          </div>
        ) : (
        <>
        {hasSession && currentUser && currentUser.role !== 'buyer' && (
          <div className="portal-switcher-bar" role="navigation" aria-label="Portal Switcher">
            {currentUser.role === 'owner' && (
              <button
                type="button"
                className={`portal-switch-pill ${effectiveRoleView === 'owner' && activePage !== 'admin-accounts' && activePage !== 'admin-deposits' ? 'is-active' : ''}`}
                onClick={() => navigatePortal('admin-overview')}
              >
                Overview
              </button>
            )}
            <button
              type="button"
              className={`portal-switch-pill ${effectiveRoleView === 'reseller' && activePage !== 'add-balance' ? 'is-active' : ''}`}
              onClick={() => navigatePortal('dashboard')}
            >
              Reseller Desk
            </button>
            <button
              type="button"
              className={`portal-switch-pill ${activePage === 'add-balance' ? 'is-active' : ''}`}
              onClick={() => navigatePortal('add-balance')}
            >
              Add Funds
            </button>
            {currentUser.role === 'owner' && (
              <button
                type="button"
                className={`portal-switch-pill ${activePage === 'admin-accounts' ? 'is-active' : ''}`}
                onClick={() => navigatePortal('admin-accounts')}
              >
                Accounts ({data.accounts.length})
              </button>
            )}
            {currentUser.role === 'owner' && (
              <button
                type="button"
                className={`portal-switch-pill ${activePage === 'admin-deposits' ? 'is-active' : ''}`}
                onClick={() => navigatePortal('admin-deposits')}
              >
                Payments{pendingDeposits + pendingOrders > 0 ? ` (${pendingDeposits + pendingOrders})` : ''}
              </button>
            )}
            <button
              type="button"
              className={`portal-switch-pill ${effectiveRoleView === 'buyer' ? 'is-active' : ''}`}
              onClick={() => navigatePortal('buyer-store')}
            >
              Storefront
            </button>
          </div>
        )}
        {hasSession && currentUser && currentUser.role === 'buyer' && (
          <div className="portal-switcher-bar" role="navigation" aria-label="Buyer Navigation">
            <button
              type="button"
              className={`portal-switch-pill ${activePage === 'buyer-store' ? 'is-active' : ''}`}
              onClick={() => navigatePortal('buyer-store')}
            >
              Storefront
            </button>
            {(currentUser.permissions.addBalance || currentUser.permissions.deposits) && (
              <button
                type="button"
                className={`portal-switch-pill ${activePage === 'buyer-wallet' ? 'is-active' : ''}`}
                onClick={() => navigatePortal('buyer-wallet')}
              >
                Wallet (${currentUser.balanceUsd.toFixed(2)})
              </button>
            )}
            <button
              type="button"
              className={`portal-switch-pill ${activePage === 'buyer-orders' ? 'is-active' : ''}`}
              onClick={() => navigatePortal('buyer-orders')}
            >
              Orders ({data.buyerOrders.length})
            </button>
            <button
              type="button"
              className={`portal-switch-pill ${activePage === 'buyer-verify' ? 'is-active' : ''}`}
              onClick={() => navigatePortal('buyer-verify')}
            >
              Verify Key
            </button>
          </div>
        )}
        {/* Public Showcase / Authenticated Buyer Checkout Views */}
        {activePage === 'buyer-store' && (
          <BuyerStoreView
            products={data.products}
            system={data.system}
            razorpay={data.razorpay}
            isAuthenticated={hasSession}
            loading={loading}
            userEmail={currentUser?.email}
            userBalanceUsd={currentUser?.balanceUsd ?? 0}
            userDiscountPercent={currentUser?.discountPercent ?? 0}
            canBuyWithCredits={
              currentUser
                ? currentUser.role === 'owner' || currentUser.permissions.generateKeys
                : false
            }
            isOwner={currentUser?.role === 'owner'}
            initialSelection={hasSession ? pendingPurchase : null}
            onConsumeInitialSelection={() => setPendingPurchase(null)}
            onRequireLogin={(intent) => openLoginWithIntent(intent)}
            onPlaceOrder={async (payload) => {
              try {
                const res = await portalApi.placeBuyerOrder(payload);
                setData((prev) => ({
                  ...prev,
                  buyerOrders: [res.order, ...prev.buyerOrders.filter((o) => o.id !== res.order.id)],
                  ...(prev.user && typeof res.remainingBalanceUsd === 'number'
                    ? { user: { ...prev.user, balanceUsd: res.remainingBalanceUsd } }
                    : {})
                }));
                if (res.order.status === 'COMPLETED') {
                  void refreshPortal(true, false);
                  notify('success', 'Key delivered from Wallet Credits');
                }
                return res;
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Order failed');
                return null;
              }
            }}
            onVerifyRazorpay={async (paymentResult) => {
              try {
                const verified = await portalApi.verifyBuyerRazorpay(paymentResult);
                await refreshPortal(true, true);
                if (verified.fulfilled && verified.order) {
                  notify('success', 'Razorpay payment verified — key issued!');
                  return verified.order;
                }
                notify('info', 'Payment submitted; checking confirmation.');
                return null;
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Razorpay verification failed');
                return null;
              }
            }}
            onCancelRazorpay={async (params) => {
              try {
                await portalApi.cancelBuyerRazorpay(params);
                await refreshPortal(true, true);
              } catch {
                // Non-fatal if background cancel fails
              }
            }}
            onNavigateOrders={() => setActivePage('buyer-orders')}
            onNavigateWallet={() => navigatePortal('buyer-wallet')}
            onNotify={notify}
          />
        )}

        {activePage === 'buyer-wallet' && hasSession && currentUser && (
          <BuyerWalletView
            balanceUsd={currentUser.balanceUsd}
            tiers={
              data.depositTiers.length > 0
                ? data.depositTiers
                : currentUser.role === 'buyer'
                  ? BUYER_DEPOSIT_TIERS
                  : DEPOSIT_TIERS
            }
            system={data.system}
            razorpay={data.razorpay}
            deposits={data.deposits}
            canAddCredits={
              currentUser.role === 'owner' ||
              currentUser.permissions.addBalance ||
              currentUser.permissions.deposits
            }
            onSubmitDeposit={async (payload) => {
              try {
                const res = await portalApi.submitBuyerDeposit(payload);
                return res.razorpay ? { razorpay: res.razorpay } : true;
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Deposit initialization failed');
                return false;
              }
            }}
            onVerifyDeposit={async (paymentResult) => {
              try {
                const verified = await portalApi.verifyBuyerRazorpay(paymentResult);
                await refreshPortal(true, true);
                notify('success', verified.fulfilled ? 'Razorpay credits added to wallet!' : 'Payment submitted');
                return verified.fulfilled;
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Razorpay verification failed');
                return false;
              }
            }}
            onSyncDeposit={async (razorpayOrderId) => {
              try {
                const synced = await portalApi.syncBuyerRazorpay({ razorpayOrderId });
                await refreshPortal(true, true);
                notify(synced.fulfilled ? 'success' : 'info', synced.fulfilled ? 'Wallet credited from Razorpay!' : 'Payment still pending on Razorpay');
                return synced.fulfilled;
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Status check failed');
                return false;
              }
            }}
            onCancelDeposit={async (razorpayOrderId) => {
              try {
                await portalApi.cancelBuyerRazorpay({ razorpayOrderId });
                await refreshPortal(true, true);
              } catch {
                // Non-fatal
              }
            }}
            onNotify={notify}
          />
        )}

        {activePage === 'buyer-verify' && (
          <BuyerVerifyView
            onVerify={async (key) => {
              try {
                return await portalApi.verifyBuyerKey(key);
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Lookup failed');
                return null;
              }
            }}
            onResetHwid={async (key) => {
              try {
                await portalApi.resetBuyerHwid(key);
                notify('success', 'HWID Reset');
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Reset failed');
              }
            }}
          />
        )}

        {activePage === 'buyer-orders' && hasSession && (
          <BuyerOrdersView
            orders={data.buyerOrders}
            products={data.products}
            onSyncRazorpayOrder={async (orderId) => {
              try {
                const res = await portalApi.syncBuyerRazorpay({ orderId });
                await refreshPortal(true, true);
                notify(res.fulfilled ? 'success' : 'info', res.fulfilled ? 'Payment verified & key delivered!' : 'Payment still pending on Razorpay');
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Status check failed');
              }
            }}
            onTrackOrder={async (orderId, buyerEmail) => {
              try {
                const res = await portalApi.trackBuyerOrder(orderId, buyerEmail);
                return res.order;
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Order lookup failed');
                return null;
              }
            }}
            onNotify={notify}
          />
        )}

        {/* Seller / Reseller Views */}
        {currentUser && currentUser.role !== 'buyer' && activePage === 'dashboard' && (
          <DashboardView
            user={currentUser}
            keys={data.keys}
            activities={data.activities}
            subSellers={data.accounts}
            onNavigate={setActivePage}
          />
        )}

        {currentUser && currentUser.role !== 'buyer' && activePage === 'key-generator' && (
          <KeyGeneratorView
            products={data.products}
            user={currentUser}
            onGenerate={async (payload) => {
              try {
                const res = await portalApi.generateKeys(payload);
                setData((prev) =>
                  prev.user ? { ...prev, user: { ...prev.user, balanceUsd: res.remainingBalanceUsd } } : prev
                );
                void refreshPortal(true, false);
                notify('success', `Generated ${res.keys.length} key(s)`);
                return res.keys;
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Generation failed');
                return null;
              }
            }}
            onNavigate={setActivePage}
            onNotify={notify}
          />
        )}

        {currentUser && currentUser.role !== 'buyer' && activePage === 'add-balance' && (
          <AddBalanceView
            tiers={data.depositTiers}
            system={data.system}
            razorpay={data.razorpay}
            deposits={data.deposits}
            onSubmitDeposit={async (payload) => {
              try {
                const res = await portalApi.submitDeposit(payload);
                return res.razorpay ? { razorpay: res.razorpay } : true;
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Deposit failed');
                return false;
              }
            }}
            onVerifyDeposit={async (paymentResult) => {
              try {
                const verified = await portalApi.verifyDepositRazorpay(paymentResult);
                await refreshPortal(true, true);
                notify('success', verified.fulfilled ? 'Razorpay credits added to wallet!' : 'Deposit submitted');
                return verified.fulfilled;
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Razorpay verification failed');
                return false;
              }
            }}
            onSyncDeposit={async (razorpayOrderId) => {
              try {
                const synced = await portalApi.syncDepositRazorpay(razorpayOrderId);
                await refreshPortal(true, true);
                notify(synced.fulfilled ? 'success' : 'info', synced.fulfilled ? 'Wallet credited from Razorpay!' : 'Payment still pending');
                return synced.fulfilled;
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Status check failed');
                return false;
              }
            }}
            onCancelDeposit={async (razorpayOrderId) => {
              try {
                await portalApi.cancelDepositRazorpay(razorpayOrderId);
                await refreshPortal(true, true);
              } catch {
                // Non-fatal
              }
            }}
            onNotify={notify}
          />
        )}

        {currentUser && currentUser.role !== 'buyer' && activePage === 'key-history' && (
          <KeyHistoryView
            keys={data.keys}
            canDeviceReset={currentUser.role === 'owner' || currentUser.permissions.deviceReset}
            canResetKeys={currentUser.role === 'owner' || currentUser.permissions.resetKeys}
            onKeyAction={async (action, key) => {
              try {
                await portalApi.keyAction({ action, licenseKey: key });
                await refreshPortal();
                notify('success', 'Updated');
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Action failed');
              }
            }}
            onNotify={notify}
          />
        )}

        {currentUser && currentUser.role !== 'buyer' && activePage === 'transactions' && (
          <TransactionsView activities={data.activities} deposits={data.deposits} />
        )}

        {currentUser && currentUser.role !== 'buyer' && activePage === 'api-access' && (
          <ApiAccessView
            apiKey={currentUser.apiKey}
            products={data.products}
            discountPercent={currentUser.discountPercent ?? 0}
            onRotateKey={async () => {
              try {
                await portalApi.rotateApiKey();
                await refreshPortal();
                notify('success', 'API key rotated');
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Rotate failed');
              }
            }}
            onNotify={notify}
          />
        )}

        {currentUser && currentUser.role !== 'buyer' && activePage === 'shop-bot' && (
          <ShopBotView
            shopBot={data.shopBot}
            onSave={async (next) => {
              try {
                await portalApi.saveShopBot(next);
                await refreshPortal();
                notify('success', 'Saved');
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Save failed');
              }
            }}
          />
        )}

        {currentUser && currentUser.role !== 'buyer' && activePage === 'sub-sellers' && (
          <SubSellersView
            subSellers={data.accounts}
            parentBalance={currentUser.balanceUsd}
            parentPermissions={currentUser.permissions}
            parentDiscountPercent={currentUser.discountPercent ?? 0}
            isRootOwner={currentUser.role === 'owner'}
            onCreateAccount={async (payload) => {
              try {
                await portalApi.createAccount(payload);
                await refreshPortal();
                notify('success', 'Account created');
                return true;
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Create failed');
                return false;
              }
            }}
            onTransferCredit={async (targetUsername, amount) => {
              try {
                await portalApi.adjustBalance(targetUsername, amount, 'add');
                await refreshPortal();
                notify('success', 'Transferred');
                return true;
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Transfer failed');
                return false;
              }
            }}
            onBanToggle={async (targetUsername, action) => {
              try {
                await portalApi.toggleBanAccount(targetUsername, action);
                await refreshPortal();
                notify('info', `${action} applied`);
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Failed');
              }
            }}
          />
        )}

        {currentUser && activePage === 'profile' && (
          <ProfilePage
            user={currentUser}
            onUpdatePassword={async (newPassword) => {
              try {
                await portalApi.updatePassword(newPassword);
                notify('success', 'Password updated');
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Update failed');
              }
            }}
          />
        )}

        {/* Owner Control Views */}
        {currentUser && currentUser.role === 'owner' && (
          <>
            {activePage === 'admin-overview' && (
              <AdminOverviewView
                accounts={data.accounts}
                keys={data.keys}
                deposits={data.deposits}
                activities={data.activities}
                productsCount={data.products.length}
                financeSummary={data.financeSummary}
                supplier={data.supplier}
                supplierBalance={data.supplierBalance}
                onSyncSupplier={async () => {
                  try {
                    const res = await portalApi.syncSupplierCatalog();
                    await refreshPortal();
                    notify('success', `Synced ${res.syncedCount} products (${res.variantCount} durations)`);
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Supplier sync failed');
                  }
                }}
                onRefreshBalance={async () => {
                  if (await refreshPortal(true, true)) {
                    notify('info', 'Refreshed supplier balance');
                  }
                }}
                onNavigate={navigatePortal}
              />
            )}

            {activePage === 'admin-accounts' && (
              <AdminAccountsView
                accounts={data.accounts}
                products={data.products}
                isRootOwner={currentUser.role === 'owner'}
                onCreateAccount={async (payload) => {
                  try {
                    await portalApi.createAccount(payload);
                    await refreshPortal();
                    notify('success', 'Account created');
                    return true;
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Create failed');
                    return false;
                  }
                }}
                onAdjustBalance={async (username, amount, mode) => {
                  try {
                    await portalApi.adjustBalance(username, amount, mode);
                    await refreshPortal();
                    notify('success', 'Balance updated');
                    return true;
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Failed');
                    return false;
                  }
                }}
                onUpdateAccess={async (username, permissions, discountPercent, allowedProducts) => {
                  try {
                    await portalApi.updateAccountPermissions(username, permissions, discountPercent, allowedProducts);
                    await refreshPortal();
                    notify('success', 'Access & pricing saved');
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Failed');
                  }
                }}
                onBanToggle={async (username, action) => {
                  try {
                    await portalApi.toggleBanAccount(username, action);
                    await refreshPortal();
                    notify('info', `${action} applied`);
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Failed');
                  }
                }}
              />
            )}

            {activePage === 'admin-catalog' && (
              <AdminCatalogView
                products={data.products}
                supplier={data.supplier}
                isRootOwner={currentUser.role === 'owner'}
                onSyncSupplier={async () => {
                  try {
                    const res = await portalApi.syncSupplierCatalog();
                    await refreshPortal(true, true);
                    notify('success', `Synced ${res.syncedCount} products (${res.variantCount} durations)`);
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Supplier sync failed');
                  }
                }}
                onApplyMarkup={async (markupPercent) => {
                  try {
                    const res = await portalApi.applyCatalogMarkup(markupPercent);
                    await refreshPortal(true, true);
                    notify('success', `Applied +${markupPercent}% across ${res.variantCount} durations`);
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Markup update failed');
                  }
                }}
                onSaveProduct={async (product) => {
                  try {
                    await portalApi.saveCatalogProduct(product);
                    await refreshPortal(true, true);
                    notify('success', 'Product saved');
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Failed');
                  }
                }}
              />
            )}

            {activePage === 'admin-deposits' && (
              <AdminDepositsView
                deposits={data.deposits}
                buyerOrders={data.buyerOrders}
                onReviewDeposit={async (depositId, decision) => {
                  try {
                    await portalApi.reviewDeposit({ depositId, decision });
                    await refreshPortal(true, true);
                    notify('success', decision === 'COMPLETED' ? 'Razorpay verified & credited!' : 'Deposit cancelled');
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Failed');
                  }
                }}
                onReviewOrder={async (orderId, decision) => {
                  try {
                    const res = await portalApi.reviewBuyerOrder({ orderId, decision });
                    await refreshPortal(true, true);
                    notify('success', res.key ? `Issued ${res.key}` : decision === 'COMPLETED' ? 'Verified & fulfilled!' : 'Order cancelled');
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Failed');
                  }
                }}
              />
            )}

            {activePage === 'admin-keys' && (
              <AdminKeysView
                keys={data.keys}
                onKeyAction={async (action, key) => {
                  try {
                    await portalApi.keyAction({ action, licenseKey: key });
                    await refreshPortal();
                    notify('success', 'Updated');
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Failed');
                  }
                }}
              />
            )}

            {activePage === 'admin-settings' && (
              <AdminSettingsView
                system={data.system}
                supplier={data.supplier}
                razorpay={data.razorpay}
                isRootOwner={currentUser.role === 'owner'}
                onSaveSystem={async (next) => {
                  try {
                    await portalApi.saveSystemConfig(next);
                    await refreshPortal(true, true);
                    notify('success', 'Portal settings saved');
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Failed');
                  }
                }}
                onSaveSupplier={async (next) => {
                  try {
                    await portalApi.saveSupplierConfig(next);
                    await refreshPortal(true, true);
                    notify('success', 'Supplier configuration updated');
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Failed');
                  }
                }}
                onSaveRazorpay={async (next) => {
                  try {
                    await portalApi.saveRazorpayConfig(next);
                    await refreshPortal(true, true);
                    notify('success', 'Razorpay gateway settings saved');
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Failed');
                  }
                }}
              />
            )}
          </>
        )}
        </>
        )}
        </Suspense>
        <StorefrontFooter brandName={data.system.brandName} />
      </main>

      {toast && <div className={`toast-banner ${toast.kind}`}>{toast.message}</div>}
    </div>
  );
};
