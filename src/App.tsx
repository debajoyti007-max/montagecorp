import React, { useCallback, useEffect, useState } from 'react';
import { getSessionToken, portalApi } from './api/client.ts';
import { DrawerMenu } from './components/DrawerMenu.tsx';
import { TopBar } from './components/TopBar.tsx';
import { defaultPageForRole, DEPOSIT_TIERS, THEME_PRESETS } from './data/constants.ts';
import { AdminAccountsView, AdminCatalogView, AdminDepositsView, AdminKeysView, AdminOverviewView, AdminSettingsView } from './pages/AdminPages.tsx';
import { BuyerOrdersView, BuyerStoreView, BuyerVerifyView } from './pages/BuyerPages.tsx';
import { LoginPage } from './pages/LoginPage.tsx';
import { ProfilePage } from './pages/ProfilePage.tsx';
import {
  AddBalanceView,
  ApiAccessView,
  DashboardView,
  KeyGeneratorView,
  KeyHistoryView,
  ShopBotView,
  SubSellersView,
  TransactionsView
} from './pages/SellerPages.tsx';
import type { NavPage, PortalBootstrapPayload, PortalRole, ThemeId } from './types/portal.ts';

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
    upiId: '',
    trc20Address: '',
    usdtToInrRate: 90,
    allowBuyerSelfHwidReset: true,
    maintenanceMode: false
  },
  depositTiers: DEPOSIT_TIERS
};

export const App: React.FC = () => {
  const [data, setData] = useState<PortalBootstrapPayload>(EMPTY_BOOTSTRAP);
  const [theme, setTheme] = useState<ThemeId>(() => {
    try {
      return (window.localStorage.getItem('montage_theme') as ThemeId) || 'steel-cyan';
    } catch {
      return 'steel-cyan';
    }
  });
  const [roleView, setRoleView] = useState<PortalRole>('reseller');
  const [activePage, setActivePage] = useState<NavPage>('key-generator');
  const [buyerMode, setBuyerMode] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [loading, setLoading] = useState(true);
  const [toast, setToast] = useState<ToastState | null>(null);

  const notify = useCallback((kind: ToastState['kind'], message: string) => {
    setToast({ kind, message });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3000);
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

  const refreshPortal = useCallback(async (keepView = true) => {
    try {
      const payload = await portalApi.fetchBootstrap();
      setData(payload);
      if (!keepView && payload.user) {
        const nextRole = payload.user.role;
        setRoleView(nextRole);
        setActivePage(defaultPageForRole(nextRole));
      }
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Failed to load portal data');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void refreshPortal(false);
  }, [refreshPortal]);

  const handleLogin = async (username: string, password: string) => {
    try {
      const res = await portalApi.login(username, password);
      setBuyerMode(false);
      await refreshPortal(false);
      setRoleView(res.role);
      setActivePage(defaultPageForRole(res.role));
      notify('success', `Signed in as @${username}`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'Sign in failed');
    }
  };

  const handleLogout = async () => {
    await portalApi.logout();
    setBuyerMode(false);
    setData((prev) => ({ ...prev, user: null }));
    await refreshPortal(false);
  };

  const hasSession = Boolean(data.user && getSessionToken());

  if (loading) {
    return (
      <div className="mc-shell login-wrap">
        <div className="mono-code" style={{ color: 'var(--ink-muted)' }}>LOADING MONTAGE CORPORATION...</div>
      </div>
    );
  }

  if (!hasSession && !buyerMode) {
    return (
      <div className="mc-shell">
        <LoginPage
          needsOwnerSetup={Boolean(data.needsOwnerSetup)}
          onLogin={handleLogin}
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
          onEnterBuyer={() => {
            setBuyerMode(true);
            setRoleView('buyer');
            setActivePage('buyer-store');
          }}
        />
        {toast && <div className={`toast-banner ${toast.kind}`}>{toast.message}</div>}
      </div>
    );
  }

  const effectiveRoleView: PortalRole = hasSession ? roleView : 'buyer';
  const currentUser = data.user;
  const pendingDeposits = data.deposits.filter((d) => d.status === 'PENDING').length;
  const pendingOrders = data.buyerOrders.filter((o) => o.status === 'PENDING').length;

  return (
    <div className="mc-shell">
      <TopBar
        roleView={effectiveRoleView}
        actualRole={currentUser?.role}
        balanceUsd={currentUser?.balanceUsd ?? 0}
        activeTheme={theme}
        alerts={data.activities.slice(0, 6).map((a) => ({ id: a.id, title: a.title, detail: a.details }))}
        onNavigate={setActivePage}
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
        onSelectPage={setActivePage}
        onSwitchRoleView={(next) => {
          setRoleView(next);
          setActivePage(defaultPageForRole(next));
        }}
        onClose={() => setMenuOpen(false)}
        onLogout={handleLogout}
      />

      <main className="workspace">
        {/* Buyer Views */}
        {activePage === 'buyer-store' && (
          <BuyerStoreView
            products={data.products}
            system={data.system}
            onPlaceOrder={async (payload) => {
              try {
                const res = await portalApi.placeBuyerOrder(payload);
                await refreshPortal();
                notify('success', 'Order completed');
                return res.order;
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Order failed');
                return null;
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

        {activePage === 'buyer-orders' && (
          <BuyerOrdersView
            orders={data.buyerOrders}
            products={data.products}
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

        {/* Seller Views */}
        {currentUser && activePage === 'dashboard' && (
          <DashboardView
            user={currentUser}
            keys={data.keys}
            activities={data.activities}
            subSellers={data.accounts}
            onNavigate={setActivePage}
          />
        )}

        {currentUser && activePage === 'key-generator' && (
          <KeyGeneratorView
            products={data.products}
            user={currentUser}
            onGenerate={async (payload) => {
              try {
                const res = await portalApi.generateKeys(payload);
                await refreshPortal();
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

        {currentUser && activePage === 'add-balance' && (
          <AddBalanceView
            tiers={data.depositTiers}
            system={data.system}
            deposits={data.deposits}
            onSubmitDeposit={async (payload) => {
              try {
                await portalApi.submitDeposit(payload);
                await refreshPortal();
                notify('success', 'Deposit submitted');
                return true;
              } catch (err) {
                notify('error', err instanceof Error ? err.message : 'Deposit failed');
                return false;
              }
            }}
          />
        )}

        {currentUser && activePage === 'key-history' && (
          <KeyHistoryView
            keys={data.keys}
            canDeviceReset={currentUser.role === 'owner' || currentUser.role === 'admin' || currentUser.permissions.deviceReset}
            canResetKeys={currentUser.role === 'owner' || currentUser.role === 'admin' || currentUser.permissions.resetKeys}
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

        {currentUser && activePage === 'transactions' && (
          <TransactionsView activities={data.activities} deposits={data.deposits} />
        )}

        {currentUser && activePage === 'api-access' && (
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

        {currentUser && activePage === 'shop-bot' && (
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

        {currentUser && activePage === 'sub-sellers' && (
          <SubSellersView
            subSellers={data.accounts}
            parentBalance={currentUser.balanceUsd}
            parentPermissions={currentUser.permissions}
            parentDiscountPercent={currentUser.discountPercent ?? 0}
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

        {/* Admin Views */}
        {currentUser && (currentUser.role === 'owner' || currentUser.role === 'admin') && (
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
                onSyncSupplier={async () => {
                  try {
                    const res = await portalApi.syncSupplierCatalog();
                    await refreshPortal();
                    notify('success', `Synced ${res.syncedCount} products (${res.variantCount} durations)`);
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Supplier sync failed');
                  }
                }}
                onNavigate={setActivePage}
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
                    await refreshPortal();
                    notify('success', `Synced ${res.syncedCount} products (${res.variantCount} durations)`);
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Supplier sync failed');
                  }
                }}
                onApplyMarkup={async (markupPercent) => {
                  try {
                    const res = await portalApi.applyCatalogMarkup(markupPercent);
                    await refreshPortal();
                    notify('success', `Applied +${markupPercent}% across ${res.variantCount} durations`);
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Markup update failed');
                  }
                }}
                onSaveProduct={async (product) => {
                  try {
                    await portalApi.saveCatalogProduct(product);
                    await refreshPortal();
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
                    await refreshPortal();
                    notify('success', `Deposit ${decision.toLowerCase()}`);
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Failed');
                  }
                }}
                onReviewOrder={async (orderId, decision) => {
                  try {
                    const res = await portalApi.reviewBuyerOrder({ orderId, decision });
                    await refreshPortal();
                    notify('success', res.key ? `Issued ${res.key}` : `Order ${decision.toLowerCase()}`);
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
                isRootOwner={currentUser.role === 'owner'}
                onSaveSystem={async (next) => {
                  try {
                    await portalApi.saveSystemConfig(next);
                    await refreshPortal();
                    notify('success', 'Gateway settings saved');
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Failed');
                  }
                }}
                onSaveSupplier={async (next) => {
                  try {
                    await portalApi.saveSupplierConfig(next);
                    await refreshPortal();
                    notify('success', 'Supplier configuration updated');
                  } catch (err) {
                    notify('error', err instanceof Error ? err.message : 'Failed');
                  }
                }}
              />
            )}
          </>
        )}
      </main>

      {toast && <div className={`toast-banner ${toast.kind}`}>{toast.message}</div>}
    </div>
  );
};
