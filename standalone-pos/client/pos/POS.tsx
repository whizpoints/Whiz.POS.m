import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Camera,
  CheckCircle2,
  Clock3,
  History,
  LayoutDashboard,
  LogOut,
  PackagePlus,
  Printer,
  RefreshCw,
  ScanLine,
  Search,
  Settings2,
  ShoppingCart,
  Trash2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../store/auth';
import { api, apiGet, apiPost, apiPut, ApiError } from '../lib/api';
import { printReceipt } from '../lib/print';
import { formatMoney, formatQty } from '../lib/format';
import { toast } from '../components/Toaster';
import { CameraScanner } from '../components/CameraScanner';
import { ManagerAuthModal, type ManagerAuthorization } from '../components/ManagerAuthModal';
import { CartTable, type CartLine } from './CartTable';
import {
  CheckoutModal,
  ProductSearchModal,
  QuickCreateModal,
  ReceiptModal,
  ReceiveModal,
  RecentSalesModal,
} from './Modals';

type Mode = 'checkout' | 'receiving';

type ManagerRequest = {
  action: string;
  title: string;
  description?: string;
  run: (authorization: ManagerAuthorization) => void | Promise<void>;
};

function makeKey() {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export function POS() {
  const navigate = useNavigate();
  const { user, business, outlet, logout, isAdmin, refresh: refreshSession } = useAuth();
  const currency = business?.settings?.currency || 'KES';

  const [mode, setMode] = useState<Mode>('checkout');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [pendingQty, setPendingQty] = useState('');
  const [qtyDraft, setQtyDraft] = useState('');
  const [now, setNow] = useState(new Date());

  const [managerRequest, setManagerRequest] = useState<ManagerRequest | null>(null);
  const [receiveProduct, setReceiveProduct] = useState<any>(null);
  const [receiveQty, setReceiveQty] = useState('1');
  const [receiveDestination, setReceiveDestination] = useState<string>(() => {
    try { return localStorage.getItem('whiz-pos-receive-destination') || '__display__'; } catch { return '__display__'; }
  });
  const [stores, setStores] = useState<any[]>([{ id: '__display__', name: 'Display shelves (this till)', kind: 'display' }]);
  const [quickCreate, setQuickCreate] = useState<{ barcode: string; qty: number } | null>(null);
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [receiptData, setReceiptData] = useState<any>(null);
  const [searchOpen, setSearchOpen] = useState(false);
  const [recentOpen, setRecentOpen] = useState(false);
  const [recentSales, setRecentSales] = useState<any[]>([]);
  const [recentLoading, setRecentLoading] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [autoPrint, setAutoPrint] = useState(() => business?.settings?.autoPrintReceipt !== false);
  const [scanBusy, setScanBusy] = useState(false);
  const [lastScan, setLastScan] = useState<string>('');
  const [syncState, setSyncState] = useState<{ linked: boolean; syncing: boolean }>({
    linked: false,
    syncing: false,
  });

  const scanRef = useRef({ buffer: '', last: 0 });
  const handlerRef = useRef<(code: string, qty?: number) => void>(() => {});

  const modalOpen =
    !!managerRequest ||
    !!receiveProduct ||
    !!quickCreate ||
    checkoutOpen ||
    !!receiptData ||
    searchOpen ||
    recentOpen ||
    cameraOpen;

  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (mode === 'receiving') {
      setPendingQty('');
      apiGet<any[]>('/api/stock/stores')
        .then((rows) => {
          const list = Array.isArray(rows) ? rows : [];
          setStores(list);
          setReceiveDestination((current) => (list.some((s) => s.id === current) ? current : '__display__'));
        })
        .catch(() => {});
    }
  }, [mode]);

  useEffect(() => {
    if (business?.settings?.autoPrintReceipt !== undefined) {
      setAutoPrint(business.settings.autoPrintReceipt !== false);
    }
  }, [business?.settings?.autoPrintReceipt]);

  async function toggleAutoPrint(value: boolean) {
    const previous = autoPrint;
    setAutoPrint(value);
    try {
      await apiPut('/api/settings/print-prefs', { autoPrintReceipt: value });
      toast(value ? 'Auto-Print Receipt is ON' : 'Auto-Print Receipt is OFF', 'success');
      await refreshSession();
    } catch (error: any) {
      setAutoPrint(previous);
      toast(error?.message || 'Could not update the print setting.', 'error');
    }
  }

  const refreshSync = useCallback(async () => {
    // Pull fresh business settings too (auto-print, idle sign-out) so admin
    // changes apply at the till without a relogin.
    refreshSession().catch(() => {});
    try {
      const status = await apiGet('/api/sync/status');
      setSyncState({
        linked: !!status.config?.linked,
        syncing: !!status.syncing,
      });
    } catch {
      setSyncState((current) => ({ ...current, linked: false }));
    }
  }, []);

  useEffect(() => {
    refreshSync();
    const timer = window.setInterval(refreshSync, 60_000);
    return () => window.clearInterval(timer);
  }, [refreshSync]);

  const totalItems = useMemo(
    () => cart.reduce((sum, line) => sum + Number(line.quantity || 0), 0),
    [cart],
  );
  const total = useMemo(
    () =>
      Math.round(
        cart.reduce((sum, line) => sum + Number(line.quantity || 0) * Number(line.unitPrice || 0), 0) * 100,
      ) / 100,
    [cart],
  );
  const selectedLine = useMemo(
    () => cart.find((line) => line.key === selectedKey) || null,
    [cart, selectedKey],
  );

  // Keep the direct quantity field in sync with the selected line so the
  // stepper, presets and typed value all describe the same number.
  useEffect(() => {
    setQtyDraft(selectedLine ? String(selectedLine.quantity) : '');
  }, [selectedKey, selectedLine?.quantity]);

  function updateLine(key: string, patch: Partial<CartLine>) {
    setCart((current) => current.map((line) => (line.key === key ? { ...line, ...patch } : line)));
  }

  function addToCart(product: any, rawQuantity = 1) {
    const isDecimal = product.allowDecimal === true;
    const quantity = isDecimal
      ? Math.max(0.001, Math.round(Number(rawQuantity || 1) * 1000) / 1000)
      : Math.max(1, Math.round(Number(rawQuantity || 1)));
    let addedKey = '';
    setCart((current) => {
      const index = current.findIndex((line) => line.productId === product.id);
      if (index >= 0) {
        const next = [...current];
        const line = next[index];
        addedKey = line.key;
        next[index] = {
          ...line,
          quantity: Math.round((Number(line.quantity || 0) + quantity) * 1000) / 1000,
          stock: Number(product.stock || line.stock || 0),
          unitPrice: Number(product.price || line.unitPrice || 0),
        };
        return next;
      }
      const key = makeKey();
      addedKey = key;
      return [
        ...current,
        {
          key,
          productId: product.id,
          barcode: product.barcode,
          name: product.name,
          unitLabel: product.unitLabel || 'pcs',
          allowDecimal: isDecimal,
          unitPrice: Number(product.price || 0),
          costPrice: product.costPrice === null ? undefined : Number(product.costPrice || 0),
          taxRate: Number(product.taxRate || 0),
          quantity,
          stock: Number(product.stock || 0),
        },
      ];
    });
    if (addedKey) setSelectedKey(addedKey);
    setLastScan(`${product.name} · ${formatQty(quantity)} ${product.unitLabel || 'pcs'}`);
    setPendingQty('');
  }

  async function handleScan(code: string, quantityOverride?: number) {
    const barcode = String(code || '').trim();
    if (!barcode || scanBusy) return;
    const qty = Number(quantityOverride ?? (pendingQty ? Number(pendingQty) : 1)) || 1;
    setScanBusy(true);
    try {
      const result = await apiGet(`/api/products/lookup?code=${encodeURIComponent(barcode)}`);
      if (mode === 'receiving') {
        setReceiveQty(String(qty));
        setReceiveProduct(result.product);
        setLastScan(`${result.product.name} ready to receive`);
      } else {
        addToCart(result.product, qty);
        toast(`${result.product.name} added`, 'success');
      }
    } catch (error: any) {
      if (error instanceof ApiError && error.status === 404) {
        setQuickCreate({ barcode, qty });
        setPendingQty('');
      } else {
        toast(error?.message || 'Could not look up that barcode.', 'error');
      }
    } finally {
      setScanBusy(false);
    }
  }

  handlerRef.current = (code, qty) => {
    handleScan(code, qty).catch(() => {});
  };

  // Hands-free global scanner: hardware/Wi-Fi scanner bursts and plain typing
  // anywhere on the till (no input focus needed). Digits + Enter/Tab looks the
  // product up; digits + '*' (e.g. 10*) arms the quantity multiplier for the
  // next scan.
  useEffect(() => {
    if (modalOpen) return;

    const submitBuffer = () => {
      const value = scanRef.current.buffer.trim();
      scanRef.current.buffer = '';
      if (value.length >= 3) handlerRef.current(value);
    };

    const isEditableTarget = (target: HTMLElement | null) => {
      const tag = target?.tagName?.toLowerCase();
      return tag === 'input' || tag === 'textarea' || tag === 'select' || !!target?.isContentEditable;
    };

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'F4') {
        event.preventDefault();
        if (isAdmin()) navigate('/admin');
        return;
      }
      if (event.ctrlKey || event.altKey || event.metaKey) return;
      const target = event.target as HTMLElement | null;
      if (isEditableTarget(target)) return;

      if (event.key === 'Escape') {
        scanRef.current.buffer = '';
        setPendingQty('');
        return;
      }
      if (event.key === ' ') {
        // Space = instant checkout when the cart has items and focus is not
        // on a button/input (those keep their native Space behaviour).
        if (mode === 'checkout' && cart.length > 0 && target?.tagName !== 'BUTTON') {
          event.preventDefault();
          setCheckoutOpen(true);
        }
        return;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        if (scanRef.current.buffer.trim().length >= 3) {
          event.preventDefault();
          submitBuffer();
        } else if (
          event.key === 'Enter' &&
          mode === 'checkout' &&
          cart.length > 0 &&
          target?.tagName !== 'BUTTON'
        ) {
          event.preventDefault();
          setCheckoutOpen(true);
        }
        return;
      }
      if (event.key === '*') {
        const digits = scanRef.current.buffer.replace(/[^\d.]/g, '');
        if (digits && Number(digits) > 0) setPendingQty(digits);
        scanRef.current.buffer = '';
        return;
      }
      if (event.key === 'Backspace') {
        scanRef.current.buffer = scanRef.current.buffer.slice(0, -1);
        return;
      }
      if (event.key.length === 1 && !/\s/.test(event.key)) {
        const nowTs = Date.now();
        // Bursts and steady typing both land here; only drop a stale buffer
        // after a long idle gap so slow reads are not chopped up.
        if (nowTs - scanRef.current.last > 2500) scanRef.current.buffer = '';
        scanRef.current.last = nowTs;
        scanRef.current.buffer += event.key;
      }
    };

    const onPaste = (event: ClipboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (isEditableTarget(target)) return;
      const text = (event.clipboardData?.getData('text') || '').trim().replace(/\s+/g, '');
      if (text.length < 3) return;
      event.preventDefault();
      scanRef.current.buffer = text;
      submitBuffer();
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('paste', onPaste);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('paste', onPaste);
    };
  }, [modalOpen, mode, cart.length, isAdmin, navigate]);

  // Common till shortcuts: F2 / Ctrl+F opens product search from anywhere,
  // Esc cancels/closes the topmost dialog (checkout handles its own Esc so
  // a busy payment is never cancelled by accident).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const keyLower = event.key.toLowerCase();
      if (event.key === 'F2' || ((event.ctrlKey || event.metaKey) && keyLower === 'f')) {
        if (!searchOpen && !modalOpen) {
          event.preventDefault();
          setSearchOpen(true);
        } else if (event.key === 'F2') {
          event.preventDefault();
        }
        return;
      }
      if (event.key !== 'Escape') return;
      if (cameraOpen) setCameraOpen(false);
      else if (searchOpen) setSearchOpen(false);
      else if (recentOpen) setRecentOpen(false);
      else if (receiptData) setReceiptData(null);
      else if (quickCreate) setQuickCreate(null);
      else if (receiveProduct) setReceiveProduct(null);
      else if (managerRequest) setManagerRequest(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cameraOpen, searchOpen, recentOpen, receiptData, quickCreate, receiveProduct, managerRequest, modalOpen]);

  // Auto-detect payments sent straight to the till: toast the cashier when a
  // new incoming M-Pesa payment lands (checkout shows the full details).
  const seenPaymentIdsRef = useRef<Set<string>>(new Set());
  const paymentsPrimedRef = useRef(false);
  useEffect(() => {
    if (modalOpen || mode !== 'checkout') return;
    let cancelled = false;
    const poll = async () => {
      try {
        const rows = await apiGet<any[]>('/api/mpesa/incoming?minutes=5');
        if (cancelled || !Array.isArray(rows)) return;
        const fresh = rows.filter(
          (row) => row?.transactionId && !seenPaymentIdsRef.current.has(row.transactionId),
        );
        if (paymentsPrimedRef.current) {
          fresh.forEach((row) => {
            toast(
              `New M-Pesa payment ${formatMoney(Number(row.amount || 0), currency)} — ${row.customerName || 'customer'} (${row.phoneMasked || ''}) received. Open checkout to apply it.`,
              'success',
            );
          });
        }
        fresh.forEach((row) => seenPaymentIdsRef.current.add(row.transactionId));
        if (seenPaymentIdsRef.current.size > 500) {
          seenPaymentIdsRef.current = new Set([...seenPaymentIdsRef.current].slice(-200));
        }
        paymentsPrimedRef.current = true;
      } catch {}
    };
    void poll();
    const timer = window.setInterval(poll, 6000);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [modalOpen, mode, currency]);

  // Strict session: sign out automatically after idleLogoutMinutes of no
  // activity (default 5, 0 disables). Never while a checkout is in progress.
  const idleLogoutMinutes = Number(business?.settings?.idleLogoutMinutes ?? 5);
  useEffect(() => {
    if (!(idleLogoutMinutes > 0)) return;
    let lastActivity = Date.now();
    const bump = () => {
      lastActivity = Date.now();
    };
    const events: Array<keyof WindowEventMap> = ['keydown', 'mousedown', 'touchstart', 'wheel'];
    events.forEach((name) => window.addEventListener(name, bump, { passive: true }));
    const timer = window.setInterval(() => {
      if (checkoutOpen) {
        lastActivity = Date.now();
        return;
      }
      if (Date.now() - lastActivity >= idleLogoutMinutes * 60_000) {
        toast('Signed out automatically after inactivity.', 'error');
        logout();
        navigate('/login', { replace: true });
      }
    }, 10_000);
    return () => {
      events.forEach((name) => window.removeEventListener(name, bump));
      window.clearInterval(timer);
    };
  }, [idleLogoutMinutes, checkoutOpen, logout, navigate]);

  function requireManager(request: ManagerRequest) {
    setManagerRequest(request);
  }

  async function logOverride(authorization: ManagerAuthorization, action: string, payload: any) {
    await apiPost('/api/audit/override', {
      overrideToken: authorization.token,
      action,
      ...payload,
    });
  }

  function increaseLine(line: CartLine) {
    const step = line.allowDecimal ? 0.1 : 1;
    updateLine(line.key, {
      quantity: Math.round((Number(line.quantity || 0) + step) * 1000) / 1000,
    });
  }

  function decreaseLine(line: CartLine) {
    const step = line.allowDecimal ? 0.1 : 1;
    const next = Math.round((Number(line.quantity || 0) - step) * 1000) / 1000;
    if (next <= 0.0001) {
      removeLine(line);
      return;
    }
    requireManager({
      action: 'REDUCE_QUANTITY',
      title: 'Reduce quantity',
      description: `Lower ${line.name} from ${formatQty(line.quantity)} to ${formatQty(next)} ${line.unitLabel}.`,
      run: async (authorization) => {
        await logOverride(authorization, 'REDUCE_QUANTITY', {
          entityType: 'CartItem',
          entityId: line.productId,
          productId: line.productId,
          productName: line.name,
          quantity: line.quantity - next,
          amount: (line.quantity - next) * line.unitPrice,
          reason: 'Quantity reduced at the till',
          metadata: { from: line.quantity, to: next },
        });
        updateLine(line.key, { quantity: next });
        toast(`Quantity reduced by ${authorization.manager.name}`, 'success');
      },
    });
  }

  function removeLine(line: CartLine) {
    requireManager({
      action: 'REMOVE_CART_ITEM',
      title: 'Remove item from sale',
      description: `${line.name} (${formatQty(line.quantity)} ${line.unitLabel}) will be removed.`,
      run: async (authorization) => {
        await logOverride(authorization, 'REMOVE_CART_ITEM', {
          entityType: 'CartItem',
          entityId: line.productId,
          productId: line.productId,
          productName: line.name,
          quantity: line.quantity,
          amount: line.quantity * line.unitPrice,
          reason: 'Item removed at the till',
        });
        setCart((current) => current.filter((row) => row.key !== line.key));
        if (selectedKey === line.key) setSelectedKey(null);
        toast(`Removed by ${authorization.manager.name}`, 'success');
      },
    });
  }

  function clearCart() {
    if (!cart.length) return;
    requireManager({
      action: 'CLEAR_CART',
      title: 'Clear the whole sale',
      description: `${cart.length} lines worth ${formatMoney(total, currency)} will be removed.`,
      run: async (authorization) => {
        await logOverride(authorization, 'CLEAR_CART', {
          entityType: 'Cart',
          quantity: totalItems,
          amount: total,
          reason: 'Cart cleared at the till',
          metadata: {
            lines: cart.map((line) => ({
              productId: line.productId,
              name: line.name,
              quantity: line.quantity,
            })),
          },
        });
        setCart([]);
        setSelectedKey(null);
        toast(`Cart cleared by ${authorization.manager.name}`, 'success');
      },
    });
  }

  function applyQuantity(input?: number | string) {
    const value = Number(input ?? pendingQty ?? 0);
    if (!(value > 0)) {
      toast('Enter a quantity greater than zero.', 'error');
      return;
    }
    const rounded = value > 0 ? Math.round(value * 1000) / 1000 : 0;
    if (!selectedLine) {
      // No line selected: the value becomes the multiplier for the next scan.
      setPendingQty(String(rounded));
      setQtyDraft(String(rounded));
      toast(`Next scan will add ${formatQty(rounded)} units`, 'success');
      return;
    }
    if (selectedLine.allowDecimal ? rounded <= 0 : rounded < 1) {
      toast('Quantity must be at least 1.', 'error');
      return;
    }
    if (rounded < selectedLine.quantity) {
      requireManager({
        action: 'REDUCE_QUANTITY',
        title: 'Set a lower quantity',
        description: `${selectedLine.name}: ${formatQty(selectedLine.quantity)} → ${formatQty(rounded)} ${selectedLine.unitLabel}.`,
        run: async (authorization) => {
          await logOverride(authorization, 'REDUCE_QUANTITY', {
            entityType: 'CartItem',
            entityId: selectedLine.productId,
            productId: selectedLine.productId,
            productName: selectedLine.name,
            quantity: selectedLine.quantity - rounded,
            amount: (selectedLine.quantity - rounded) * selectedLine.unitPrice,
            reason: 'Quantity reduced at the till',
            metadata: { from: selectedLine.quantity, to: rounded },
          });
          updateLine(selectedLine.key, { quantity: rounded });
          setQtyDraft(String(rounded));
          setPendingQty('');
          toast(`Quantity set by ${authorization.manager.name}`, 'success');
        },
      });
      return;
    }
    updateLine(selectedLine.key, { quantity: rounded });
    setQtyDraft(String(rounded));
    setPendingQty('');
    toast('Quantity updated', 'success');
  }

  function receiveSaved(result: any) {
    setReceiveProduct(null);
    toast(
      `Received ${formatQty(result.quantity)} ${result.product?.unitLabel || 'units'} of ${result.product?.name}. New stock ${formatQty(result.newStock)}.`,
      'success',
    );
    setCart((current) =>
      current.map((line) =>
        line.productId === result.product?.id
          ? { ...line, stock: Number(result.newStock || line.stock) }
          : line,
      ),
    );
  }

  function quickCreated(product: any) {
    const barcode = quickCreate?.barcode || '';
    const qty = quickCreate?.qty || 1;
    setQuickCreate(null);
    toast(`${product.name} created`, 'success');
    if (mode === 'receiving') {
      setReceiveQty(String(qty));
      setReceiveProduct(product);
    } else {
      addToCart(product, qty);
    }
    setLastScan(`${product.name} · ${barcode}`);
  }

  async function loadRecentSales() {
    setRecentLoading(true);
    try {
      const rows = await apiGet('/api/sales?limit=40');
      setRecentSales(rows);
    } catch (error: any) {
      toast(error?.message || 'Could not load sales.', 'error');
    } finally {
      setRecentLoading(false);
    }
  }

  function openRecent() {
    setRecentOpen(true);
    loadRecentSales();
  }

  function viewSale(sale: any) {
    apiGet(`/api/sales/${sale.id}`)
      .then((data) => {
        setRecentOpen(false);
        setReceiptData(data);
      })
      .catch((error: any) => toast(error?.message || 'Could not load that receipt.', 'error'));
  }

  function voidSale(sale: any) {
    requireManager({
      action: 'VOID_SALE',
      title: 'Void this sale',
      description: `${sale.receiptNumber} · ${formatMoney(sale.totalAmount, currency)}. Stock will be returned to the shelf.`,
      run: async (authorization) => {
        await apiPost(`/api/sales/${sale.id}/void`, {
          overrideToken: authorization.token,
          reason: 'Voided from the POS by manager',
        });
        toast(`Sale voided by ${authorization.manager.name}`, 'success');
        setRecentOpen(false);
        await loadRecentSales();
      },
    });
  }

  function completeSale(data: any) {
    // Zero-lag reset: the sale is already saved in SQLite, so clear the cart
    // and hand the till straight back to the cashier. Printing runs in the
    // background and never blocks the next scan.
    setCheckoutOpen(false);
    setCart([]);
    setSelectedKey(null);
    setPendingQty('');
    scanRef.current.buffer = '';
    refreshSync();

    const receipt = data?.receipt;
    if (autoPrint && receipt) {
      toast(`Sale complete · ${receipt.receiptNumber}`, 'success');
      void printReceipt(
        { receipt, items: data.items || [], business, outlet },
        { silent: business?.settings?.silentPrint === true },
      )
        .then((result: any) => {
          if (result && result.success === false && !result.canceled) {
            toast(
              result.reason || 'Receipt could not be printed. Find it under Recent sales to reprint.',
              'error',
            );
          }
        })
        .catch(() => {
          toast('Receipt could not be printed. Find it under Recent sales to reprint.', 'error');
        });
      setTimeout(() => {
        const active = document.activeElement as HTMLElement | null;
        if (active && active !== document.body) active.blur?.();
      }, 0);
    } else {
      setReceiptData(data);
    }
  }

  function signOut() {
    logout();
    navigate('/login', { replace: true });
  }

  const greeting = (() => {
    const hour = now.getHours();
    if (hour < 12) return 'Good morning';
    if (hour < 17) return 'Good afternoon';
    return 'Good evening';
  })();

  return (
    <div className="pos-shell">
      {/* ------------------------------------------------------------- topbar */}
      <header className="pos-topbar">
        <div className="pos-brand">
          <img className="logo-img" src="/logo.png" alt="WhizPoint" />
          <div>
            <div style={{ lineHeight: 1.1 }}>WhizPoint POS</div>
            <div className="muted small" style={{ fontWeight: 500 }}>
              {outlet?.name || 'Main Outlet'}
            </div>
          </div>
        </div>

        <div className="mode-switch">
          <button
            className={mode === 'checkout' ? 'active' : ''}
            onClick={() => setMode('checkout')}
          >
            <ShoppingCart size={15} /> Checkout
          </button>
          <button
            className={mode === 'receiving' ? 'active receive' : ''}
            onClick={() => setMode('receiving')}
          >
            <PackagePlus size={15} /> Stock receiving
          </button>
        </div>

        {mode === 'receiving' ? (
          <label className="receive-dest-pill" title="Default place for received goods (applies to scans until you switch)">
            <span className="muted small" style={{ marginRight: 6 }}>Receive to</span>
            <select
              className="select"
              style={{ height: 34, padding: '0 10px', minWidth: 190 }}
              value={receiveDestination}
              onChange={(e) => {
                const v = e.target.value;
                setReceiveDestination(v);
                try { localStorage.setItem('whiz-pos-receive-destination', v); } catch {}
              }}
            >
              {stores.map((s) => (
                <option key={s.id} value={s.id}>{s.id === '__display__' ? 'Shelves (sell now)' : `Store: ${s.name}`}</option>
              ))}
            </select>
          </label>
        ) : null}

        <div className="topbar-spacer" />

        <span className="muted small" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <Clock3 size={14} />
          {now.toLocaleTimeString('en-KE', { hour: '2-digit', minute: '2-digit' })}
        </span>

        <button
          className={`pill ${syncState.linked ? 'green' : 'amber'}`}
          title={syncState.linked ? 'Backoffice linked' : 'Standalone — not linked to a backoffice'}
          onClick={() => navigate(isAdmin() ? '/admin/sync' : '/pos')}
          style={{ border: '1px solid transparent' }}
        >
          {syncState.linked ? <Wifi size={12} /> : <WifiOff size={12} />}
          {syncState.syncing ? 'Syncing' : syncState.linked ? 'Linked' : 'Standalone'}
        </button>

        <button
          type="button"
          className={`mini-toggle topbar-print-toggle ${autoPrint ? 'on' : ''}`}
          role="switch"
          aria-checked={autoPrint}
          title={
            autoPrint
              ? 'Auto-Print Receipt is ON — receipts print after each sale'
              : 'Auto-Print Receipt is OFF — tap to turn receipt printing on'
          }
          onClick={() => void toggleAutoPrint(!autoPrint)}
        >
          <Printer size={15} />
          <span>Auto-Print</span>
          <span className={`toggle ${autoPrint ? 'on' : ''}`}>
            <span className="knob" />
          </span>
        </button>

        <button
          className="icon-btn"
          title="Scan with camera"
          onClick={() => setCameraOpen(true)}
        >
          <Camera size={17} />
        </button>

        {isAdmin() ? (
          <button className="icon-btn" title="Back office (Admin only)" onClick={() => navigate('/admin')}>
            <LayoutDashboard size={17} />
          </button>
        ) : null}

        <div className="cashier-chip">
          <div className="avatar">
            {(user?.name || 'U')
              .split(' ')
              .map((part) => part[0])
              .slice(0, 2)
              .join('')
              .toUpperCase()}
          </div>
          <div style={{ lineHeight: 1.15 }}>
            <div style={{ fontWeight: 700, fontSize: 12.5 }}>{user?.name}</div>
            <div className="muted" style={{ fontSize: 10.5, textTransform: 'uppercase', letterSpacing: 0.5 }}>
              {user?.role}
            </div>
          </div>
          <button className="icon-btn" title="Sign out" onClick={signOut} style={{ marginLeft: 4 }}>
            <LogOut size={15} />
          </button>
        </div>
      </header>

      {/* -------------------------------------------------------------- main */}
      <div className="pos-main">
        <div className="pos-left">
          <div className="panel cart-wrap">
            <div className="pos-scanbar">
              <div className="scan-status">
                <span className="scan-pulse" />
                {scanBusy ? 'Reading barcode…' : 'Scanner ready — scan anywhere'}
              </div>
              {mode === 'checkout' ? (
                <>
                  {pendingQty ? (
                    <span className="multiplier-pill">
                      ×{pendingQty} next scan
                      <button
                        className="btn btn-sm btn-ghost"
                        style={{ padding: '1px 5px' }}
                        onClick={() => setPendingQty('')}
                      >
                        clear
                      </button>
                    </span>
                  ) : null}
                  {lastScan ? <span className="muted small">Last: {lastScan}</span> : null}
                </>
              ) : (
                <span className="pill green">
                  <PackagePlus size={12} /> Receiving mode
                </span>
              )}
              <div style={{ marginLeft: 'auto' }} className="row">
                <span className="muted small">
                  <kbd>Space</kbd> checkout
                </span>
                <button className="btn btn-sm" onClick={() => setSearchOpen(true)}>
                  <Search size={14} /> Find item
                </button>
                <button className="btn btn-sm" onClick={() => setCameraOpen(true)}>
                  <Camera size={14} /> Camera
                </button>
              </div>
            </div>

            {mode === 'checkout' ? (
              <>
                <CartTable
                  lines={cart}
                  selectedKey={selectedKey}
                  currency={currency}
                  onSelect={setSelectedKey}
                  onIncrease={increaseLine}
                  onDecrease={decreaseLine}
                  onRemove={removeLine}
                />
                <div className="cart-totalbar">
                  <div>
                    <div className="label">Items</div>
                    <div className="amount" style={{ fontSize: 18 }}>
                      {formatQty(totalItems)}
                    </div>
                  </div>
                  <div>
                    <div className="label">Lines</div>
                    <div className="amount" style={{ fontSize: 18 }}>
                      {cart.length}
                    </div>
                  </div>
                  <div style={{ marginLeft: 'auto', textAlign: 'right' }}>
                    <div className="label">Running total</div>
                    <div className="amount" style={{ fontSize: 28, color: '#2563eb' }}>
                      {formatMoney(total, currency)}
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <div className="cart-empty" style={{ padding: 60 }}>
                <PackagePlus size={54} className="big" style={{ opacity: 0.6, color: '#059669' }} />
                <div style={{ fontWeight: 700, color: '#111827', fontSize: 16 }}>
                  Scan a product to receive stock
                </div>
                <div className="small" style={{ maxWidth: 420 }}>
                  Unknown barcodes can be turned into new products with a name, selling unit,
                  cost and selling price. Use the Find item button to receive without a barcode.
                </div>
                {lastScan ? <div className="pill green">{lastScan}</div> : null}
              </div>
            )}
          </div>
        </div>

        {/* ------------------------------------------------------- right rail */}
        <div className="pos-right">
          <div className="total-card">
            <div className="label">{mode === 'checkout' ? 'Amount due' : 'Receiving session'}</div>
            <div className="value">{mode === 'checkout' ? formatMoney(total, currency) : 'Stock in'}</div>
            <div className="total-sub">
              <span>{greeting}, {user?.name?.split(' ')[0] || 'there'}</span>
              <span>{mode === 'checkout' ? `${cart.length} lines` : `${lastScan || 'ready'}`}</span>
            </div>
          </div>

          <div className="panel">
            <div className="panel-head" style={{ padding: '11px 14px' }}>
              <h3>Quick actions</h3>
            </div>
            <div className="panel-body" style={{ padding: 12 }}>
              <div className="quick-grid">
                <button className="quick-btn" onClick={() => setSearchOpen(true)}>
                  <Search size={17} color="#2563eb" /> Find item
                </button>
                <button className="quick-btn" onClick={() => setCameraOpen(true)}>
                  <Camera size={17} color="#2563eb" /> Camera scan
                </button>
                {mode === 'checkout' ? (
                  <>
                    <button className="quick-btn" onClick={openRecent}>
                      <History size={17} color="#6b7280" /> Recent sales
                    </button>
                    <button className="quick-btn" onClick={clearCart} disabled={!cart.length}>
                      <Trash2 size={17} color="#dc2626" /> Clear cart
                    </button>
                  </>
                ) : (
                  <>
                    <button className="quick-btn" onClick={() => setMode('checkout')}>
                      <ShoppingCart size={17} color="#2563eb" /> Go to checkout
                    </button>
                    <button className="quick-btn" onClick={openRecent}>
                      <History size={17} color="#6b7280" /> Recent sales
                    </button>
                  </>
                )}
              </div>

              {mode === 'checkout' ? (
                <button
                  className="btn btn-success btn-lg btn-block"
                  style={{ marginTop: 10 }}
                  disabled={!cart.length}
                  onClick={() => setCheckoutOpen(true)}
                >
                  <CheckCircle2 size={18} /> Take payment
                </button>
              ) : (
                <div className="alert" style={{ marginTop: 10 }}>
                  Scanning here never changes a sale. Every scan opens a stock receipt.
                </div>
              )}
            </div>
          </div>

          <div className="panel qty-panel">
            <div className="panel-head" style={{ padding: '11px 14px' }}>
              <Settings2 size={15} color="#2563eb" />
              <h3>Quantity</h3>
              <span className="muted small" style={{ marginLeft: 'auto' }}>
                {selectedLine ? 'Selected line' : 'Next scan'}
              </span>
            </div>
            <div className="panel-body qty-body" style={{ padding: 12 }}>
              {selectedLine ? (
                <>
                  <div className="qty-selected">
                    <div className="qty-selected-name">{selectedLine.name}</div>
                    <div className="qty-selected-meta">
                      {formatQty(selectedLine.quantity)} {selectedLine.unitLabel} ·{' '}
                      {formatMoney(selectedLine.unitPrice, currency)} each
                    </div>
                  </div>

                  <div className="qty-stepper">
                    <button
                      type="button"
                      className="qty-step"
                      title="Decrease quantity"
                      onClick={() => decreaseLine(selectedLine)}
                    >
                      −
                    </button>
                    <input
                      className="qty-input"
                      inputMode="decimal"
                      value={qtyDraft}
                      onChange={(event) => setQtyDraft(event.target.value.replace(/[^\d.]/g, ''))}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') {
                          event.preventDefault();
                          applyQuantity(qtyDraft);
                        }
                      }}
                      aria-label={`Quantity for ${selectedLine.name}`}
                    />
                    <button
                      type="button"
                      className="qty-step"
                      title="Increase quantity"
                      onClick={() => increaseLine(selectedLine)}
                    >
                      +
                    </button>
                  </div>

                  <div className="qty-presets">
                    {[1, 2, 3, 5, 10].map((value) => (
                      <button
                        key={value}
                        type="button"
                        className={`qty-chip ${Number(qtyDraft) === value ? 'active' : ''}`}
                        onClick={() => applyQuantity(value)}
                      >
                        ×{value}
                      </button>
                    ))}
                  </div>

                  <div className="grid-2" style={{ marginTop: 8 }}>
                    <button
                      className="btn btn-sm btn-primary"
                      onClick={() => applyQuantity(qtyDraft)}
                    >
                      Set quantity
                    </button>
                    <button className="btn btn-sm btn-danger" onClick={() => removeLine(selectedLine)}>
                      <Trash2 size={14} /> Remove line
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <div className="qty-next">
                    <span className="qty-next-value">×{pendingQty || '1'}</span>
                    <span className="qty-next-label">units on the next scan</span>
                  </div>
                  <div className="qty-presets">
                    {[1, 2, 3, 5, 10].map((value) => (
                      <button
                        key={value}
                        type="button"
                        className={`qty-chip ${Number(pendingQty || 1) === value ? 'active' : ''}`}
                        onClick={() => {
                          setPendingQty(value === 1 ? '' : String(value));
                          setQtyDraft(value === 1 ? '' : String(value));
                        }}
                      >
                        ×{value}
                      </button>
                    ))}
                  </div>
                  <p className="muted small" style={{ margin: '8px 0 0' }}>
                    Pick a cart line to change what is already in the basket. Presets then apply to
                    that line instead of the next scan.
                  </p>
                </>
              )}

              <div className="qty-foot">
                <span className="qty-hint">
                  <kbd>10</kbd>
                  <kbd>*</kbd> sets a next-scan multiplier
                </span>
                {pendingQty ? (
                  <button
                    type="button"
                    className="qty-clear"
                    onClick={() => {
                      setPendingQty('');
                      setQtyDraft(selectedLine ? String(selectedLine.quantity) : '');
                    }}
                  >
                    Clear ×{pendingQty}
                  </button>
                ) : null}
              </div>
            </div>
          </div>

          <div className="panel" style={{ padding: '10px 14px' }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="muted small">
                <ScanLine size={13} style={{ verticalAlign: -2 }} /> Barcode engine online
              </span>
              <button className="btn btn-sm btn-ghost" onClick={refreshSync}>
                <RefreshCw size={13} /> Sync
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* ------------------------------------------------------------ modals */}
      {managerRequest ? (
        <ManagerAuthModal
          action={managerRequest.action}
          title={managerRequest.title}
          description={managerRequest.description}
          onClose={() => setManagerRequest(null)}
          onAuthorized={async (authorization) => {
            const request = managerRequest;
            setManagerRequest(null);
            try {
              await request.run(authorization);
            } catch (error: any) {
              toast(error?.message || 'The action could not be completed.', 'error');
            }
          }}
        />
      ) : null}

      {receiveProduct ? (
        <ReceiveModal
          product={receiveProduct}
          initialQuantity={receiveQty}
          defaultDestination={receiveDestination}
          stores={stores}
          onDestinationChange={(id) => { setReceiveDestination(id); try { localStorage.setItem('whiz-pos-receive-destination', id); } catch {} }}
          onClose={() => setReceiveProduct(null)}
          onSaved={receiveSaved}
        />
      ) : null}

      {quickCreate ? (
        <QuickCreateModal
          barcode={quickCreate.barcode}
          mode={mode}
          defaultQuantity={quickCreate.qty}
          onClose={() => setQuickCreate(null)}
          onCreated={quickCreated}
        />
      ) : null}

      {checkoutOpen ? (
        <CheckoutModal
          lines={cart}
          currency={currency}
          autoPrintReceipt={autoPrint}
          onToggleAutoPrint={(value) => void toggleAutoPrint(value)}
          onClose={() => setCheckoutOpen(false)}
          onCompleted={completeSale}
        />
      ) : null}

      {receiptData ? (
        <ReceiptModal
          data={receiptData}
          business={business}
          outlet={outlet}
          onClose={() => setReceiptData(null)}
          onNewSale={() => setReceiptData(null)}
        />
      ) : null}

      {searchOpen ? (
        <ProductSearchModal
          mode={mode === 'receiving' ? 'receiving' : 'checkout'}
          onClose={() => setSearchOpen(false)}
          onPick={(product) => {
            setSearchOpen(false);
            if (mode === 'receiving') {
              setReceiveQty('1');
              setReceiveProduct(product);
            } else {
              addToCart(product, 1);
              toast(`${product.name} added`, 'success');
            }
          }}
        />
      ) : null}

      {recentOpen ? (
        <RecentSalesModal
          sales={recentSales}
          loading={recentLoading}
          onClose={() => setRecentOpen(false)}
          onRefresh={loadRecentSales}
          onView={viewSale}
          onVoid={voidSale}
        />
      ) : null}

      {cameraOpen ? (
        <CameraScanner
          title={mode === 'receiving' ? 'Scan product to receive' : 'Scan product barcode'}
          onClose={() => setCameraOpen(false)}
          onScan={(value) => {
            setCameraOpen(false);
            handleScan(value);
          }}
        />
      ) : null}
    </div>
  );
}
