import React, { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { getSessionToken, invalidateBootstrapDedup, portalApi, readPublicBootstrapCache } from './api/client.ts';
import { CinemaHud } from './components/CinemaHud.tsx';
import { DrawerMenu } from './components/DrawerMenu.tsx';
import { StageBackground } from './components/StageBackground.tsx';
import { StorefrontFooter } from './components/StorefrontFooter.tsx';
import { TopBar } from './components/TopBar.tsx';
import { defaultPageForRole, DEPOSIT_TIERS, THEME_PRESETS } from './data/constants.ts';
import { BuyerOrdersView, BuyerStoreView, BuyerVerifyView, BuyerWalletView } from './pages/BuyerPages.tsx';
import type { NavPage, PendingPurchaseIntent, PortalBootstrapPayload, PortalRole, QualityPreference, ThemeId } from './types/portal.ts';
import { useCardSpotlight } from './utils/motion.ts';
import { applyThemeCssTokens, StageEngine, type StageStatusSnapshot } from './utils/stageEngine.ts';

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
const DashboardView = lazy(() => loadSeller().then((m) => ({ default: m.DashboardView })));
const KeyGeneratorView = lazy(() => loadSeller().then((m) => ({ default: m.KeyGeneratorView })));
const KeyHistoryView = lazy(() => loadSeller().then((m) => ({ default: m.KeyHistoryView })));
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
    botUsername: '',
    botToken: '',
    enabled: false,
    notifyOnKeyMint: false,
    notifyOnDeposit: false,
    notifyOnLowBalance: false,
    lowBalanceThresholdUsd: 0,
    welcomeMessage: ''
  },
  system: {
    brandName: 'MONTAGE CORPORATION',
    apiBaseUrl: '',
    usdtToInrRate: 90,
    allowBuyerSelfHwidReset: false,
    maintenanceMode: false,
    minTopupUsd: 1,
    maxTopupUsd: 100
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
    depositTiers: Array.isArray(cached.depositTiers) && cached.depositTiers.length > 0 ? cached.depositTiers : DEPOSIT_TIERS
  };
}

function readSavedTheme(): ThemeId {
  try {
    const raw = window.localStorage.getItem('montage_theme') as ThemeId | null;
    if (raw && THEME_PRESETS.some((p) => p.id === raw)) return raw;
  } catch {}
  return 'steel-cyan';
}

function readSavedQuality(): QualityPreference {
  try {
    const raw = window.localStorage.getItem('montage_quality') as QualityPreference | null;
    if (raw === 'auto' || raw === 'high' || raw === 'balanced' || raw === 'eco') return raw;
  } catch {}
  return 'auto';
}

export const App: React.FC = () => {
  const [data, setData] = useState<PortalBootstrapPayload>(() => buildInitialBootstrap());
  const [theme, setTheme] = useState<ThemeId>(() => readSavedTheme());
  const [qualityPref, setQualityPref] = useState<QualityPreference>(() => readSavedQuality());
  const [stageEngine] = useState<StageEngine>(() => new StageEngine(readSavedTheme(), readSavedQuality()));
  const [stageStatus, setStageStatus] = useState<StageStatusSnapshot>(() => stageEngine.getSnapshot());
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

  useEffect(() => stageEngine.subscribe(setStageStatus), [stageEngine]);

  useEffect(() => {
    applyThemeCssTokens(theme);
    stageEngine.setTheme(theme);
    try {
      window.localStorage.setItem('montage_theme', theme);
    } catch {}
  }, [theme, stageEngine]);

  useEffect(() => {
    stageEngine.setQualityPreference(qualityPref);
    try {
      window.localStorage.setItem('montage_quality', qualityPref);
    } catch {}
  }, [qualityPref, stageEngine]);

  useCardSpotlight(stageStatus.activeQuality);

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
      } else if (page === 'key-generator') {
        if (currentUser && currentUser.role !== 'buyer') {
          setRoleView((prev) => {
            if (currentUser.role === 'owner' && (prev === 'owner' || prev === 'buyer')) {
              return 'owner';
            }
            return prev === 'owner' ? 'owner' : 'reseller';
          });
        }
      } else if (
        page === 'dashboard' ||
        page === 'add-balance' ||
        page === 'key-history' ||
        page === 'transactions' ||
        page === 'sub-sellers'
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

  useEffect(() => {
    stageEngine.syncScrollMetrics();
  }, [stageEngine, activePage, authScreen, loading, waitingForSession]);

  const effectiveRoleView: PortalRole = hasSession ? roleView : 'buyer';
  const pendingDeposits = data.deposits.filter((d) => d.status === 'PENDING').length;
  const pendingOrders = data.buyerOrders.filter((o) => o.status === 'PENDING').length;

  return (
    <>
      <StageBackground engine={stageEngine} />

      {authScreen && !hasSession ? (
        <div className="mc-shell">
          <Suspense
            fallback={
              <div className="workspace">
                <div className="cyber-frame skeleton-card" style={{ maxWidth: 420, margin: '48px auto', minHeight: 220 }}>
                  <div className="skeleton-line w60" />
                  <div className="skeleton-line w80" />
                </div>
              </div>
            }
          >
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
      ) : (
        <div className="mc-shell">
          <TopBar
            roleView={effectiveRoleView}
            actualRole={currentUser?.role}
            username={currentUser?.username}
            balanceUsd={currentUser?.balanceUsd ?? 0}
            supplierBalance={currentUser?.role === 'owner' ? data.supplierBalance : undefined}
            activeTheme={theme}
            qualityPref={stageStatus.qualityPref}
            activeQuality={stageStatus.activeQuality}
            backend={stageStatus.backend}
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
            onSelectQuality={setQualityPref}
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
            <div key={activePage} className="view-stage-enter">
        {hasSession && currentUser && currentUser.role !== 'buyer' && (
          <div className="portal-switcher-bar" role="navigation" aria-label="Portal Switcher">
            {currentUser.role === 'owner' ? (
              effectiveRoleView === 'owner' ? (
                <>
                  <button
                    type="button"
                    className={`portal-switch-pill ${activePage === 'admin-overview' ? 'is-active' : ''}`}
                    onClick={() => navigatePortal('admin-overview')}
                  >
                    Dashboard
                  </button>
                  <button
                    type="button"
                    className={`portal-switch-pill ${activePage === 'key-generator' ? 'is-active' : ''}`}
                    onClick={() => navigatePortal('key-generator')}
                  >
                    Generate Key
                  </button>
                  <button
                    type="button"
                    className={`portal-switch-pill ${activePage === 'admin-accounts' ? 'is-active' : ''}`}
                    onClick={() => navigatePortal('admin-accounts')}
                  >
                    Users ({data.accounts.length})
                  </button>
                  <button
                    type="button"
                    className={`portal-switch-pill ${activePage === 'admin-catalog' ? 'is-active' : ''}`}
                    onClick={() => navigatePortal('admin-catalog')}
                  >
                    Products ({data.products.length})
                  </button>
                  <button
                    type="button"
                    className={`portal-switch-pill ${activePage === 'admin-deposits' ? 'is-active' : ''}`}
                    onClick={() => navigatePortal('admin-deposits')}
                  >
                    Orders{pendingDeposits + pendingOrders > 0 ? ` (${pendingDeposits + pendingOrders})` : ''}
                  </button>
                  <button
                    type="button"
                    className={`portal-switch-pill ${activePage === 'admin-keys' ? 'is-active' : ''}`}
                    onClick={() => navigatePortal('admin-keys')}
                  >
                    Licenses
                  </button>
                  <button
                    type="button"
                    className={`portal-switch-pill ${activePage === 'admin-settings' ? 'is-active' : ''}`}
                    onClick={() => navigatePortal('admin-settings')}
                  >
                    Settings
                  </button>
                  <button
                    type="button"
                    className="portal-switch-pill"
                    onClick={() => navigatePortal('dashboard')}
                  >
                    Reseller
                  </button>
                  <button
                    type="button"
                    className="portal-switch-pill"
                    onClick={() => navigatePortal('buyer-store')}
                  >
                    Storefront
                  </button>
                </>
              ) : effectiveRoleView === 'buyer' ? (
                <>
                  <button
                    type="button"
                    className="portal-switch-pill"
                    onClick={() => navigatePortal('admin-overview')}
                  >
                    &larr; Admin
                  </button>
                  <button
                    type="button"
                    className={`portal-switch-pill ${activePage === 'buyer-store' ? 'is-active' : ''}`}
                    onClick={() => navigatePortal('buyer-store')}
                  >
                    Storefront
                  </button>
                  <button
                    type="button"
                    className={`portal-switch-pill ${activePage === 'buyer-wallet' ? 'is-active' : ''}`}
                    onClick={() => navigatePortal('buyer-wallet')}
                  >
                    Wallet
                  </button>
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
                    Check Key
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="portal-switch-pill"
                    onClick={() => navigatePortal('admin-overview')}
                  >
                    &larr; Admin
                  </button>
                  <button
                    type="button"
                    className={`portal-switch-pill ${activePage === 'dashboard' ? 'is-active' : ''}`}
                    onClick={() => navigatePortal('dashboard')}
                  >
                    Dashboard
                  </button>
                  <button
                    type="button"
                    className={`portal-switch-pill ${activePage === 'key-generator' ? 'is-active' : ''}`}
                    onClick={() => navigatePortal('key-generator')}
                  >
                    Generate Key
                  </button>
                  <button
                    type="button"
                    className={`portal-switch-pill ${activePage === 'key-history' ? 'is-active' : ''}`}
                    onClick={() => navigatePortal('key-history')}
                  >
                    My Keys
                  </button>
                  <button
                    type="button"
                    className={`portal-switch-pill ${activePage === 'add-balance' ? 'is-active' : ''}`}
                    onClick={() => navigatePortal('add-balance')}
                  >
                    Wallet
                  </button>
                  <button
                    type="button"
                    className="portal-switch-pill"
                    onClick={() => navigatePortal('buyer-store')}
                  >
                    Storefront
                  </button>
                </>
              )
            ) : (
              <>
                <button
                  type="button"
                  className={`portal-switch-pill ${activePage === 'dashboard' ? 'is-active' : ''}`}
                  onClick={() => navigatePortal('dashboard')}
                >
                  Dashboard
                </button>
                <button
                  type="button"
                  className={`portal-switch-pill ${activePage === 'key-generator' ? 'is-active' : ''}`}
                  onClick={() => navigatePortal('key-generator')}
                >
                  Generate Key
                </button>
                <button
                  type="button"
                  className={`portal-switch-pill ${activePage === 'key-history' ? 'is-active' : ''}`}
                  onClick={() => navigatePortal('key-history')}
                >
                  My Keys
                </button>
                <button
                  type="button"
                  className={`portal-switch-pill ${activePage === 'add-balance' ? 'is-active' : ''}`}
                  onClick={() => navigatePortal('add-balance')}
                >
                  Wallet
                </button>
                <button
                  type="button"
                  className={`portal-switch-pill ${effectiveRoleView === 'buyer' ? 'is-active' : ''}`}
                  onClick={() => navigatePortal('buyer-store')}
                >
                  Storefront
                </button>
              </>
            )}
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
              Check Key
            </button>
          </div>
        )}
        {!hasSession && (
          <div className="portal-switcher-bar" role="navigation" aria-label="Store Navigation">
            <button
              type="button"
              className={`portal-switch-pill ${activePage === 'buyer-store' ? 'is-active' : ''}`}
              onClick={() => navigatePortal('buyer-store')}
            >
              Storefront
            </button>
            <button
              type="button"
              className={`portal-switch-pill ${activePage === 'buyer-orders' ? 'is-active' : ''}`}
              onClick={() => navigatePortal('buyer-orders')}
            >
              Track Order
            </button>
            <button
              type="button"
              className={`portal-switch-pill ${activePage === 'buyer-verify' ? 'is-active' : ''}`}
              onClick={() => navigatePortal('buyer-verify')}
            >
              Check Key
            </button>
          </div>
        )}
        {/* Public Showcase / Authenticated Buyer Checkout Views */}
        {activePage === 'buyer-store' && (
          <BuyerStoreView
            products={data.products}
            system={data.system}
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
            onNavigateOrders={() => navigatePortal('buyer-orders')}
            onNavigateWallet={() => navigatePortal('buyer-wallet')}
            onOpenAuth={() => openLoginWithIntent()}
            onNotify={notify}
          />
        )}

        {activePage === 'buyer-wallet' && hasSession && currentUser && (
          <BuyerWalletView
            balanceUsd={currentUser.balanceUsd}
            username={currentUser.username}
            system={data.system}
            paymentGateway={data.paymentGateway}
            deposits={data.deposits}
            canAddCredits={
              currentUser.role === 'owner' ||
              currentUser.permissions.addBalance ||
              currentUser.permissions.deposits
            }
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
          />
        )}

        {activePage === 'buyer-orders' && (
          <BuyerOrdersView
            orders={data.buyerOrders}
            products={data.products}
            isAuthenticated={hasSession}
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
            onNotify={notify}
          />
        )}

        {currentUser && currentUser.role !== 'buyer' && activePage === 'add-balance' && (
          <AddBalanceView
            balanceUsd={currentUser.balanceUsd}
            username={currentUser.username}
            system={data.system}
            paymentGateway={data.paymentGateway}
            deposits={data.deposits}
          />
        )}

        {currentUser && currentUser.role !== 'buyer' && activePage === 'key-history' && (
          <KeyHistoryView
            keys={data.keys}
            onNotify={notify}
          />
        )}

        {currentUser && currentUser.role !== 'buyer' && activePage === 'transactions' && (
          <TransactionsView activities={data.activities} deposits={data.deposits} />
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
                    notify('success', decision === 'COMPLETED' ? 'Approved & credited!' : 'Deposit rejected');
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Failed');
                  }
                }}
                onReviewOrder={async (orderId, decision) => {
                  try {
                    const res = await portalApi.reviewBuyerOrder({ orderId, decision });
                    await refreshPortal(true, true);
                    notify('success', res.key ? `Issued ${res.key}` : decision === 'COMPLETED' ? 'Fulfilled!' : 'Order rejected');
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
                paymentGateway={data.paymentGateway}
                supplier={data.supplier}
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
              />
            )}
          </>
        )}
            </div>
            )}
            </Suspense>
            <StorefrontFooter brandName={data.system.brandName} />
          </main>

          {toast && <div className={`toast-banner ${toast.kind}`}>{toast.message}</div>}
        </div>
      )}

      <CinemaHud engine={stageEngine} activeTheme={theme} onSelectTheme={setTheme} />
    </>
  );
};
