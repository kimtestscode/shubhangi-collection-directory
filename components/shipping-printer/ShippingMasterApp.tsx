'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  ScanLine, Camera, CameraOff, Download, Trash2, Search, CheckCircle2,
  AlertTriangle, XCircle, Loader2, PackageCheck, CalendarDays, Calendar, Printer, Truck,
  ExternalLink, MessageCircle, Upload, Image as ImageIcon, Clock, Edit3, Check,
  X, ChevronDown, Sparkles, AlertCircle, RefreshCw, CheckSquare, Square, Layers, Eraser, Scissors,
  Rocket, FileText, CheckCheck, Wallet, ClipboardList, Box, Scale
} from 'lucide-react';
import { useLanguage } from '@/lib/languageContext';
import {
  ShippingEntry, ShippingStatus, CourierPartner, COURIER_META,
  formatShippedAt, istDateKey, getTimeElapsed, getWhatsAppUrl,
  cleanMobileNumber, buildWhatsAppTrackingMessage,
  resolveCourierMeta, getShippingStatusMeta,
  PackageSpecs, BoxPreset, BOX_PRESETS, DEFAULT_PACKAGE_SPECS, parsePackageSpecs, parseOrderAmount
} from '@/lib/shipping';
import { Order } from '@/lib/address-printer/order';
import ShippingPrintPreview from './ShippingPrintPreview';

export interface PrintBundle {
  id: string;
  dateKey: string;
  timeLabel: string;
  dateLabel: string;
  displayName: string;
  orderIds: string[];
  orderNumbers: string[];
  count: number;
  timestamp: number;
}

function entryToOrder(e: ShippingEntry): Order {
  return {
    id: e.id,
    orderNumber: e.order_number,
    to: {
      name: e.customer_name || 'Customer',
      address: e.customer_address || '',
      city: e.customer_city || '',
      pincode: e.customer_pincode || '',
      mobile: e.customer_mobile || '',
    },
    from: {
      rawBlock: 'Shubhangi Collection',
    },
    rawText: [
      e.customer_name,
      e.customer_mobile,
      e.customer_address,
      e.customer_city,
      e.customer_pincode,
    ]
      .filter(Boolean)
      .join('\n'),
    warnings: [],
  };
}

type Feedback =
  | { kind: 'success'; order: string; at?: string; note?: string }
  | { kind: 'duplicate'; order: string; at?: string }
  | { kind: 'error'; message: string };

const HANDED_TO_KEY = 'shubhangi_shipping_handed_to';

/** Short beep so the packer knows a scan registered without looking at the screen. */
function beep(freq: number, ms = 120) {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    const osc = ctx.createOscillator();
    osc.frequency.value = freq;
    osc.connect(ctx.destination);
    osc.start();
    setTimeout(() => { osc.stop(); ctx.close(); }, ms);
  } catch {
    /* audio is a nicety, never block on it */
  }
}

export default function ShippingMasterApp() {
  const { lang } = useLanguage();
  const isMr = lang === 'mr';
  const tx = (en: string, mr: string) => (isMr ? mr : en);

  const [entries, setEntries] = useState<ShippingEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const [highlightId, setHighlightId] = useState<string | null>(null);

  // Status Filter Tabs: 'all' | 'pending' | 'out_for_delivery' | 'delivered' | 'rto'
  const [statusTab, setStatusTab] = useState<'all' | 'pending' | 'out_for_delivery' | 'delivered' | 'rto'>('all');

  // Live Shiprocket Tracking Sync State
  const [srSyncing, setSrSyncing] = useState(false);

  // Handover Accountability State (When handing parcels to courier person)
  const [handoverModalOpen, setHandoverModalOpen] = useState(false);
  const [handoverTargetIds, setHandoverTargetIds] = useState<string[]>([]);
  const [handoverPerson, setHandoverPerson] = useState('');
  const [handoverTime, setHandoverTime] = useState('');
  const [handoverBusy, setHandoverBusy] = useState(false);

  const [manualCode, setManualCode] = useState('');
  const [handedTo, setHandedTo] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState('');

  const [search, setSearch] = useState('');
  const [multiSearchOpen, setMultiSearchOpen] = useState(false);
  const [pasteInputText, setPasteInputText] = useState('');
  const [filterDate, setFilterDate] = useState('');
  const [filterCourier, setFilterCourier] = useState<string>('all');

  // Helper for dates in local YYYY-MM-DD
  const getTodayDateStr = useCallback(() => {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }, []);

  const getYesterdayDateStr = useCallback(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }, []);

  // Ongoing pickup date state - Defaults to current ongoing date!
  const [pickupDate, setPickupDate] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });
  const pickupDateRef = useRef(pickupDate);
  useEffect(() => {
    pickupDateRef.current = pickupDate;
  }, [pickupDate]);

  const isBackDated = pickupDate !== getTodayDateStr();

  // Edit Tracking Modal / Drawer state
  const [editingEntry, setEditingEntry] = useState<ShippingEntry | null>(null);
  const [editCourier, setEditCourier] = useState<CourierPartner>('shree_maruti');
  const [editDocket, setEditDocket] = useState('');
  const [editShippingCost, setEditShippingCost] = useState('');
  const [editPhotoUrl, setEditPhotoUrl] = useState('');
  const [editShippedAt, setEditShippedAt] = useState('');
  const [editStatus, setEditStatus] = useState<ShippingStatus>('picked_up');
  const [editHandedTo, setEditHandedTo] = useState('');
  const [editCustomerName, setEditCustomerName] = useState('');
  const [editCustomerMobile, setEditCustomerMobile] = useState('');
  const [editCustomerAddress, setEditCustomerAddress] = useState('');
  const [editCustomerLandmark, setEditCustomerLandmark] = useState('');
  const [editCustomerPincode, setEditCustomerPincode] = useState('');
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);

  // Bulk Selection State
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkDateModalOpen, setBulkDateModalOpen] = useState(false);
  const [bulkTargetDate, setBulkTargetDate] = useState<string>(() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  });

  // Bundle Filtering & Bulk Reprint State
  const [selectedBundleId, setSelectedBundleId] = useState<string>('');
  const [reprintModalOpen, setReprintModalOpen] = useState(false);
  const [reprintOrders, setReprintOrders] = useState<Order[]>([]);

  // Shiprocket PDF Cropper State
  const [cropModalOpen, setCropModalOpen] = useState(false);
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [cropLayout, setCropLayout] = useState<'8_on_1' | '4_on_1' | '2_on_1'>('8_on_1');
  const [croppingBusy, setCroppingBusy] = useState(false);

  // Shiprocket API Dispatch & Courier Selection State
  const [srDispatchOpen, setSrDispatchOpen] = useState(false);
  const [srCheckingRates, setSrCheckingRates] = useState(false);
  const [srBooking, setSrBooking] = useState(false);
  const [srOrders, setSrOrders] = useState<any[]>([]);
  const [srWalletBalance, setSrWalletBalance] = useState<number | null>(null);
  const [srSuccessData, setSrSuccessData] = useState<{
    results: any[];
    label_url?: string | null;
    cropped_pdf_base64?: string | null;
    manifest_url?: string | null;
    manifest_pdf_base64?: string | null;
  } | null>(null);

  // Manifest Generation State
  const [manifestBusy, setManifestBusy] = useState(false);

  // Order Package Dimensions & Weight State
  const [packagesMap, setPackagesMap] = useState<Record<string, PackageSpecs>>({});
  const [boxModalEntry, setBoxModalEntry] = useState<ShippingEntry | null>(null);
  const [boxModalSpecs, setBoxModalSpecs] = useState<PackageSpecs>(DEFAULT_PACKAGE_SPECS);
  const [bulkBoxModalOpen, setBulkBoxModalOpen] = useState(false);
  const [bulkBoxPresetId, setBulkBoxPresetId] = useState<string>('standard');
  const [srRateRecalculating, setSrRateRecalculating] = useState<Record<string, boolean>>({});
  const [editPackageSpecs, setEditPackageSpecs] = useState<PackageSpecs>(DEFAULT_PACKAGE_SPECS);
  // Order Amount / Declared Value State (from WhatsApp / manual)
  const [orderAmountsMap, setOrderAmountsMap] = useState<Record<string, number>>({});
  const [editOrderAmount, setEditOrderAmount] = useState<string>('');

  // Batch Multi-Scan Input State
  const [isBatchScanOpen, setIsBatchScanOpen] = useState(false);
  const [batchOrdersText, setBatchOrdersText] = useState('');
  const [submittingBatch, setSubmittingBatch] = useState(false);

  // Photo viewer modal
  const [viewingPhotoUrl, setViewingPhotoUrl] = useState<string | null>(null);

  const handedToRef = useRef('');
  const lastScanRef = useRef<{ code: string; time: number }>({ code: '', time: 0 });
  const busyRef = useRef(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // ─── load master ──────────────────────────────────────────────────────────
  const loadEntries = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await fetch('/api/shipping', { cache: 'no-store' });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to load');
      setEntries(body);
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadEntries(); }, [loadEntries]);

  useEffect(() => {
    try {
      const saved = localStorage.getItem(HANDED_TO_KEY);
      if (saved) setHandedTo(saved);
    } catch { /* ignore */ }
  }, []);

  useEffect(() => {
    handedToRef.current = handedTo;
    try { localStorage.setItem(HANDED_TO_KEY, handedTo); } catch { /* ignore */ }
  }, [handedTo]);

  // Load saved packages from localStorage
  useEffect(() => {
    try {
      const saved = localStorage.getItem('sc_shipping_packages');
      if (saved) {
        setPackagesMap(JSON.parse(saved));
      }
    } catch {}
  }, []);

  const updateOrderPackage = useCallback((orderNumber: string, specs: PackageSpecs) => {
    setPackagesMap((prev) => {
      const next = { ...prev, [orderNumber]: specs };
      try {
        localStorage.setItem('sc_shipping_packages', JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const getOrderPackageSpecs = useCallback(
    (e: { order_number: string; notes?: string | null }): PackageSpecs => {
      if (packagesMap[e.order_number]) return packagesMap[e.order_number];
      const fromNote = parsePackageSpecs(e.notes);
      if (fromNote) return fromNote;
      return DEFAULT_PACKAGE_SPECS;
    },
    [packagesMap]
  );

  // Load saved order amounts from localStorage
  useEffect(() => {
    try {
      const saved = localStorage.getItem('sc_shipping_order_amounts');
      if (saved) {
        setOrderAmountsMap(JSON.parse(saved));
      }
    } catch {}
  }, []);

  const updateOrderAmount = useCallback((orderNumber: string, amount: number) => {
    setOrderAmountsMap((prev) => {
      const next = { ...prev, [orderNumber]: amount };
      try {
        localStorage.setItem('sc_shipping_order_amounts', JSON.stringify(next));
      } catch {}
      return next;
    });
  }, []);

  const getOrderAmount = useCallback(
    (e: { order_number: string; notes?: string | null }): number | null => {
      if (typeof orderAmountsMap[e.order_number] === 'number') {
        return orderAmountsMap[e.order_number];
      }
      const fromNote = parseOrderAmount(e.notes);
      if (typeof fromNote === 'number') return fromNote;
      return null;
    },
    [orderAmountsMap]
  );

  // ─── record a scan ────────────────────────────────────────────────────────
  const submitOrder = useCallback(async (raw: string) => {
    const code = raw.trim();
    if (!code || busyRef.current) return;

    // Camera sees the same QR for many frames; ignore repeats of the same code for a few seconds.
    const now = Date.now();
    if (lastScanRef.current.code === code && now - lastScanRef.current.time < 4000) return;
    lastScanRef.current = { code, time: now };

    busyRef.current = true;
    setSubmitting(true);
    try {
      const chosenDate = pickupDateRef.current;
      const todayStr = getTodayDateStr();
      let shippedAtIso: string | undefined = undefined;
      if (chosenDate && chosenDate !== todayStr) {
        const now = new Date();
        const [y, m, d] = chosenDate.split('-').map(Number);
        const customDate = new Date(y, m - 1, d, now.getHours(), now.getMinutes(), now.getSeconds());
        shippedAtIso = customDate.toISOString();
      } else {
        shippedAtIso = new Date().toISOString();
      }

      const res = await fetch('/api/shipping', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_number: code,
          handed_to: handedToRef.current,
          shipped_at: shippedAtIso,
          force_update: true,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || 'Failed to save');

      const entry: ShippingEntry = body.entry;
      if (body.status === 'created' || body.status === 'updated') {
        setEntries((prev) => {
          const filtered = prev.filter((x) => x.id !== entry.id);
          return [entry, ...filtered];
        });
        setFeedback({
          kind: 'success',
          order: entry.order_number,
          at: entry.shipped_at || undefined,
          note: body.status === 'updated' ? tx('Pickup date updated ✓', 'पिकअप तारीख बदलली ✓') : undefined,
        });
        beep(880);
        navigator.vibrate?.(80);
      } else {
        setFeedback({ kind: 'duplicate', order: entry.order_number, at: entry.shipped_at || undefined });
        beep(300, 300);
        navigator.vibrate?.([100, 60, 100]);
      }
      setHighlightId(entry.id);
      setTimeout(() => setHighlightId(null), 3000);
    } catch (e) {
      setFeedback({ kind: 'error', message: e instanceof Error ? e.message : 'Failed to save' });
      lastScanRef.current = { code: '', time: 0 }; // allow an immediate retry
      beep(200, 400);
    } finally {
      busyRef.current = false;
      setSubmitting(false);
    }
  }, [tx]);

  const submitRef = useRef(submitOrder);
  useEffect(() => { submitRef.current = submitOrder; }, [submitOrder]);

  // ─── camera ───────────────────────────────────────────────────────────────
  useEffect(() => {
    if (!cameraOn) return;
    let cancelled = false;
    let scanner: import('html5-qrcode').Html5Qrcode | null = null;

    (async () => {
      try {
        const { Html5Qrcode } = await import('html5-qrcode');
        if (cancelled) return;
        scanner = new Html5Qrcode('qr-reader');
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 240, height: 240 } },
          (text) => submitRef.current(text),
          () => { /* per-frame "no code found" noise */ },
        );
        if (cancelled) await scanner.stop().catch(() => {});
      } catch (e) {
        if (cancelled) return;
        const msg = e instanceof Error ? e.message : String(e);
        setCameraError(
          /permission|denied|notallowed/i.test(msg)
            ? tx('Camera permission was blocked. Allow camera access in browser and try again.', 'कॅमेराची परवानगी नाकारली गेली. ब्राउझरमध्ये परवानगी द्या.')
            : tx('Could not start camera. Needs HTTPS and camera device.', 'कॅमेरा सुरू होऊ शकला नाही. HTTPS आणि कॅमेरा आवश्यक आहे.'),
        );
        setCameraOn(false);
      }
    })();

    return () => {
      cancelled = true;
      if (scanner) {
        const s = scanner;
        s.stop().then(() => s.clear()).catch(() => {});
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cameraOn]);

  function toggleCamera() {
    setCameraError('');
    setCameraOn((on) => !on);
  }

  function handleManualSubmit(e: React.FormEvent) {
    e.preventDefault();
    const code = manualCode;
    setManualCode('');
    lastScanRef.current = { code: '', time: 0 };
    submitOrder(code);
  }

  async function handleDelete(entry: ShippingEntry) {
    const ok = window.confirm(
      tx(
        `Are you sure you want to permanently delete order #${entry.order_number} from shipping master?`,
        `ऑर्डर #${entry.order_number} शिपिंग मास्टरमधून कायमची हटवायची आहे का?`
      ),
    );
    if (!ok) return;
    const res = await fetch(`/api/shipping/${entry.id}`, { method: 'DELETE' });
    if (res.ok) {
      setEntries((prev) => prev.filter((x) => x.id !== entry.id));
      setSelectedIds((prev) => prev.filter((id) => id !== entry.id));
      lastScanRef.current = { code: '', time: 0 };
      if (editingEntry?.id === entry.id) setEditingEntry(null);
    } else {
      const body = await res.json().catch(() => ({}));
      setFeedback({ kind: 'error', message: body.error || 'Failed to remove' });
    }
  }

  // 1-Click Clear Address for single order
  async function handleClearAddressSingle(entry: ShippingEntry) {
    if (
      !window.confirm(
        tx(
          `Clear customer address for Order #${entry.order_number}? (The order record remains in shipping master)`,
          `ऑर्डर #${entry.order_number} चा पत्ता काढून टाकायचा का? (ऑर्डर क्रमांक तसाच राहील)`
        )
      )
    ) {
      return;
    }
    try {
      const res = await fetch(`/api/shipping/${entry.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          customer_address: null,
          customer_city: null,
          customer_pincode: null,
        }),
      });
      const updated = await res.json();
      if (!res.ok) throw new Error(updated.error || 'Failed to clear address');
      setEntries((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      beep(880, 80);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Error clearing address');
    }
  }

  // ─── Bulk & Batch Actions ─────────────────────────────────────────────────
  function handleToggleSelectAll(filteredEntries: ShippingEntry[]) {
    const visibleIds = filteredEntries.map((e) => e.id);
    const allSelected = visibleIds.length > 0 && visibleIds.every((id) => selectedIds.includes(id));
    if (allSelected) {
      setSelectedIds((prev) => prev.filter((id) => !visibleIds.includes(id)));
    } else {
      setSelectedIds((prev) => Array.from(new Set([...prev, ...visibleIds])));
    }
  }

  function handleToggleSelectOne(id: string) {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  }

  async function handleBulkClearAddresses() {
    if (selectedIds.length === 0) return;
    if (
      !window.confirm(
        tx(
          `Clear customer address details on ${selectedIds.length} selected orders?`,
          `निवडलेल्या ${selectedIds.length} ऑर्डर्सचे पत्ते काढून टाकायचे आहेत का?`
        )
      )
    ) {
      return;
    }
    setBulkBusy(true);
    try {
      const res = await fetch('/api/shipping/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear_addresses', ids: selectedIds }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to clear addresses');
      const updatedMap = new Map((data.updated || []).map((u: ShippingEntry) => [u.id, u]));
      setEntries((prev) =>
        prev.map((e) => (updatedMap.has(e.id) ? (updatedMap.get(e.id) as ShippingEntry) : e))
      );
      setSelectedIds([]);
      beep(880, 100);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Error clearing addresses');
    } finally {
      setBulkBusy(false);
    }
  }

  function handleBulkPrintAgain() {
    const selectedEntries = entries.filter((e) => selectedIds.includes(e.id));
    if (selectedEntries.length === 0) {
      alert(
        tx(
          'Please select at least 1 order to print.',
          'कृपया प्रिंट करण्यासाठी किमान 1 ऑर्डर निवडा.'
        )
      );
      return;
    }
    const ordersToPrint = selectedEntries.map(entryToOrder);
    setReprintOrders(ordersToPrint);
    setReprintModalOpen(true);
  }

  function handlePrintSingle(entry: ShippingEntry) {
    setReprintOrders([entryToOrder(entry)]);
    setReprintModalOpen(true);
  }

  async function handleCropSubmit() {
    if (!cropFile) {
      alert(tx('Please select a Shiprocket PDF file.', 'कृपया शिपरोकेट PDF फाईल निवडा.'));
      return;
    }
    setCroppingBusy(true);
    try {
      const formData = new FormData();
      formData.append('file', cropFile);
      formData.append('layout', cropLayout);

      const res = await fetch('/api/shipping/crop-labels', {
        method: 'POST',
        body: formData,
      });

      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data.error || 'Failed to crop labels');
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const layoutFileTag = cropLayout === '8_on_1' ? '8_on_A4' : cropLayout === '4_on_1' ? '4_on_A4' : '2_on_A4';
      a.download = `Shiprocket_Labels_${layoutFileTag}_${Date.now()}.pdf`;
      a.click();
      URL.revokeObjectURL(url);

      setCropModalOpen(false);
      setCropFile(null);
      beep(880, 120);
      const layoutLabel = cropLayout === '8_on_1' ? '8-on-1' : cropLayout === '4_on_1' ? '4-on-1' : '2-on-1';
      const layoutLabelMr = cropLayout === '8_on_1' ? '८-ऑन-१' : cropLayout === '4_on_1' ? '४-ऑन-१' : '२-ऑन-१';
      setFeedback({
        kind: 'success',
        order: 'Shiprocket Labels',
        note: tx(
          `Cropped ${layoutLabel} A4 PDF downloaded successfully! ✓`,
          `क्रॉप केलेले ${layoutLabelMr} A4 PDF यशस्वीरित्या डाऊनलोड झाले! ✓`
        ),
      });
    } catch (e: any) {
      alert(e.message || 'Error processing PDF');
    } finally {
      setCroppingBusy(false);
    }
  }

  // ─── Shiprocket Dispatch & Manifest Handlers ──────────────────────────────

  async function handleOpenShiprocketDispatch() {
    if (selectedIds.length === 0) return;
    const selectedEntries = entries.filter((e) => selectedIds.includes(e.id));
    if (selectedEntries.length === 0) return;

    // Filter out already booked/shipped orders to prevent duplicate booking & duplicate charges
    const alreadyBooked = selectedEntries.filter(
      (e) =>
        (e.tracking_number && e.tracking_number.trim().length > 0) ||
        ['picked_up', 'out_for_delivery', 'in_transit', 'delivered'].includes(e.status)
    );
    const unbookedEntries = selectedEntries.filter(
      (e) =>
        !(
          (e.tracking_number && e.tracking_number.trim().length > 0) ||
          ['picked_up', 'out_for_delivery', 'in_transit', 'delivered'].includes(e.status)
        )
    );

    if (unbookedEntries.length === 0) {
      alert(
        tx(
          `All selected ${selectedEntries.length} order(s) already have AWBs / tracking numbers registered! Duplicate booking prevented.`,
          `निवडलेल्या सर्व ${selectedEntries.length} ऑर्डर्स आधीच बुक झाल्या आहेत! पुन्हा बुकिंग करण्याची गरज नाही.`
        )
      );
      return;
    }

    if (alreadyBooked.length > 0) {
      alert(
        tx(
          `Note: ${alreadyBooked.length} already booked order(s) (e.g. #${alreadyBooked[0].order_number}) were automatically excluded to prevent duplicate booking. Proceeding with remaining ${unbookedEntries.length} order(s).`,
          `सूचना: आधीच बुक झालेल्या ${alreadyBooked.length} ऑर्डर्स वगळल्या आहेत. उर्वरित ${unbookedEntries.length} ऑर्डर्स बुक करत आहोत.`
        )
      );
    }

    setSrDispatchOpen(true);
    setSrCheckingRates(true);
    setSrSuccessData(null);
    setSrWalletBalance(null);

    const initialOrders = unbookedEntries.map((e) => {
      const cleanPin = (e.customer_pincode || '').replace(/\D/g, '').slice(-6);
      const pkg = getOrderPackageSpecs(e);
      const parsedAmt = getOrderAmount(e);
      return {
        order_number: e.order_number,
        customer_name: e.customer_name || 'Customer',
        customer_mobile: e.customer_mobile || '',
        customer_address: e.customer_address || '',
        customer_city: e.customer_city || '',
        customer_pincode: cleanPin || e.customer_pincode || '',
        weight_kg: pkg.weight_kg,
        dimensions_cm: { length: pkg.length, breadth: pkg.breadth, height: pkg.height },
        box_preset: pkg.preset_id === 'medium' ? 'standard' : (pkg.preset_id || 'standard'),
        declared_value: parsedAmt && parsedAmt > 0 ? parsedAmt : 299,
        available_couriers: [] as any[],
        selected_courier: null as any,
        error: '',
      };
    });
    setSrOrders(initialOrders);

    try {
      const CHUNK_SIZE = 25;
      const allRateResults: any[] = [];

      for (let i = 0; i < initialOrders.length; i += CHUNK_SIZE) {
        const chunk = initialOrders.slice(i, i + CHUNK_SIZE);
        const res = await fetch('/api/shipping/shiprocket/check-rates', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            orders: chunk.map((o) => ({
              order_number: o.order_number,
              customer_pincode: o.customer_pincode,
              weight_kg: o.weight_kg,
              dimensions_cm: o.dimensions_cm,
            })),
          }),
        });

        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Failed to check rates');

        if (typeof data.wallet_balance === 'number') {
          setSrWalletBalance(data.wallet_balance);
        }

        if (Array.isArray(data.results)) {
          allRateResults.push(...data.results);
        }
      }

      const rateMap = new Map(allRateResults.map((r: any) => [r.order_number, r]));

      setSrOrders((prev) =>
        prev.map((o) => {
          const rateInfo: any = rateMap.get(o.order_number);
          if (!rateInfo) return o;
          return {
            ...o,
            available_couriers: rateInfo.available_couriers || [],
            selected_courier: rateInfo.selected_courier || null,
            error: rateInfo.error || '',
          };
        })
      );
    } catch (err: any) {
      alert(err.message || 'Error checking courier rates');
    } finally {
      setSrCheckingRates(false);
    }
  }

  function handleSelectCourierForOrder(orderNumber: string, courierCompanyId: number) {
    setSrOrders((prev) =>
      prev.map((o) => {
        if (o.order_number !== orderNumber) return o;
        const found = o.available_couriers.find(
          (c: any) => c.courier_company_id === courierCompanyId
        );
        return { ...o, selected_courier: found || null };
      })
    );
  }

  async function handleUpdateOrderBoxInShiprocketModal(
    orderNumber: string,
    presetId: string,
    customSpecs?: Partial<PackageSpecs>
  ) {
    let newSpecs: PackageSpecs;
    if (presetId === 'custom') {
      const existing = srOrders.find((o) => o.order_number === orderNumber);
      newSpecs = {
        preset_id: 'custom',
        length: customSpecs?.length ?? existing?.dimensions_cm?.length ?? 18,
        breadth: customSpecs?.breadth ?? existing?.dimensions_cm?.breadth ?? 12,
        height: customSpecs?.height ?? existing?.dimensions_cm?.height ?? 4,
        weight_kg: customSpecs?.weight_kg ?? existing?.weight_kg ?? 0.2,
      };
    } else {
      const foundPreset =
        BOX_PRESETS.find((p) => p.id === presetId || (presetId === 'medium' && p.id === 'standard')) ||
        BOX_PRESETS[0];
      newSpecs = {
        preset_id: foundPreset.id,
        length: foundPreset.length,
        breadth: foundPreset.breadth,
        height: foundPreset.height,
        weight_kg: customSpecs?.weight_kg ?? foundPreset.weight_kg,
      };
    }

    updateOrderPackage(orderNumber, newSpecs);

    // Update srOrders state with new package dimensions and weight
    setSrOrders((prev) =>
      prev.map((o) => {
        if (o.order_number !== orderNumber) return o;
        return {
          ...o,
          weight_kg: newSpecs.weight_kg,
          dimensions_cm: {
            length: newSpecs.length,
            breadth: newSpecs.breadth,
            height: newSpecs.height,
          },
          box_preset: newSpecs.preset_id,
        };
      })
    );

    // Re-check rate dynamically for this single order
    const targetOrder = srOrders.find((o) => o.order_number === orderNumber);
    if (!targetOrder || !targetOrder.customer_pincode) return;

    setSrRateRecalculating((prev) => ({ ...prev, [orderNumber]: true }));
    try {
      const res = await fetch('/api/shipping/shiprocket/check-rates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orders: [
            {
              order_number: orderNumber,
              customer_pincode: targetOrder.customer_pincode,
              weight_kg: newSpecs.weight_kg,
              dimensions_cm: {
                length: newSpecs.length,
                breadth: newSpecs.breadth,
                height: newSpecs.height,
              },
            },
          ],
        }),
      });
      const data = await res.json();
      if (res.ok && data.results && data.results[0]) {
        const rateInfo = data.results[0];
        setSrOrders((prev) =>
          prev.map((o) => {
            if (o.order_number !== orderNumber) return o;
            const prevId = o.selected_courier?.courier_company_id;
            const reMatched = rateInfo.available_couriers?.find(
              (c: any) => c.courier_company_id === prevId
            );
            return {
              ...o,
              available_couriers: rateInfo.available_couriers || [],
              selected_courier: reMatched || rateInfo.selected_courier || null,
              error: rateInfo.error || '',
            };
          })
        );
      }
    } catch (e) {
      console.error('Rate re-check failed:', e);
    } finally {
      setSrRateRecalculating((prev) => ({ ...prev, [orderNumber]: false }));
    }
  }

  function handleUpdateOrderAmountInShiprocketModal(orderNumber: string, amount: number) {
    updateOrderAmount(orderNumber, amount);
    setSrOrders((prev) =>
      prev.map((o) => {
        if (o.order_number !== orderNumber) return o;
        return { ...o, declared_value: amount };
      })
    );
  }

  function handleBulkSetCourierPreference(type: 'delhivery' | 'cheapest') {
    setSrOrders((prev) =>
      prev.map((o) => {
        if (!o.available_couriers || o.available_couriers.length === 0) return o;
        if (type === 'delhivery') {
          const delhivery =
            o.available_couriers.find((c: any) => /delhivery.*surface/i.test(c.courier_name)) ||
            o.available_couriers.find((c: any) => /delhivery/i.test(c.courier_name));
          if (delhivery) return { ...o, selected_courier: delhivery };
        }
        const sorted = [...o.available_couriers].sort((a: any, b: any) => a.rate - b.rate);
        return { ...o, selected_courier: sorted[0] || o.selected_courier };
      })
    );
  }

  async function handleConfirmShiprocketBooking() {
    const validOrders = srOrders.filter((o) => o.selected_courier && !o.error);
    if (validOrders.length === 0) {
      alert('No valid orders with assigned couriers to book.');
      return;
    }

    setSrBooking(true);
    try {
      const res = await fetch('/api/shipping/shiprocket/create-shipments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orders: validOrders.map((o) => ({
            order_number: o.order_number,
            customer_name: o.customer_name,
            customer_address: o.customer_address,
            customer_city: o.customer_city,
            customer_pincode: o.customer_pincode,
            customer_mobile: o.customer_mobile,
            courier_company_id: o.selected_courier.courier_company_id,
            declared_value: o.declared_value && o.declared_value > 0 ? o.declared_value : 299,
            weight_kg: o.weight_kg || 0.2,
            dimensions_cm: o.dimensions_cm || { length: 18, breadth: 12, height: 4 },
          })),
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to book shipments');

      setSrSuccessData(data);

      // Auto-trigger download of cropped 8-on-1 A4 labels
      if (data.cropped_pdf_base64) {
        downloadBase64Pdf(
          data.cropped_pdf_base64,
          `Shiprocket_Labels_8_on_A4_${Date.now()}.pdf`
        );
      }

      beep(880, 150);
      loadEntries();
    } catch (err: any) {
      alert(err.message || 'Error booking shipments on Shiprocket');
    } finally {
      setSrBooking(false);
    }
  }

  // ─── Shiprocket Live Tracking Sync ─────────────────────────────────────────
  async function handleSyncShiprocketTracking() {
    setSrSyncing(true);
    try {
      const res = await fetch('/api/shipping/shiprocket/sync-tracking', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Sync failed');

      await loadEntries();
      beep(880, 100);
      const newlyLinked = data.newly_linked_awbs || 0;
      const statusUpdated = data.updated || 0;
      setFeedback({
        kind: 'success',
        order: `${newlyLinked} new AWBs synced, ${data.checked || 0} parcels tracked`,
        note: tx(
          `Shiprocket Sync Complete: ${newlyLinked} orders linked with live Shiprocket AWBs, and ${statusUpdated} milestone updates recorded.`,
          `शिपरॉकेट सिंक पूर्ण: ${newlyLinked} ऑर्डर्सचे AWB सिंक झाले, आणि ${statusUpdated} डिलिव्हरी अपडेट झाले.`
        ),
      });
    } catch (err: any) {
      beep(220, 200);
      alert(err.message || 'Error syncing Shiprocket tracking');
    } finally {
      setSrSyncing(false);
    }
  }

  // ─── Handover Accountability Handlers ─────────────────────────────────────
  function openHandoverModal(ids: string[]) {
    if (ids.length === 0) return;
    setHandoverTargetIds(ids);
    setHandoverPerson(handedTo || 'Delhivery Pickup Agent');
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const localIso = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`;
    setHandoverTime(localIso);
    setHandoverModalOpen(true);
  }

  async function handleConfirmHandover() {
    if (handoverTargetIds.length === 0) return;
    setHandoverBusy(true);
    try {
      const shippedIso = handoverTime ? new Date(handoverTime).toISOString() : new Date().toISOString();
      const person = handoverPerson.trim() || 'Courier Pickup Agent';
      const res = await fetch('/api/shipping/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'mark_out_for_delivery',
          ids: handoverTargetIds,
          shipped_at: shippedIso,
          handed_to: person,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update handover status');

      await loadEntries();
      setHandoverModalOpen(false);
      setSelectedIds([]);
      beep(880, 100);
      setFeedback({
        kind: 'success',
        order: `${data.count} parcels`,
        at: shippedIso,
        note: tx(
          `Accountability Logged: ${data.count} parcel(s) marked Out for Delivery / Handed to "${person}" at ${formatShippedAt(shippedIso)} ✓`,
          `जबाबदारी नोंद: ${data.count} पार्सल "${person}" कडे दिल्याची नोंद झाली (${formatShippedAt(shippedIso)}) ✓`
        ),
      });
    } catch (err: any) {
      beep(220, 200);
      alert(err.message || 'Failed to mark out for delivery');
    } finally {
      setHandoverBusy(false);
    }
  }

  function downloadBase64Pdf(base64: string, filename: string) {
    const byteCharacters = atob(base64);
    const byteNumbers = new Array(byteCharacters.length);
    for (let i = 0; i < byteCharacters.length; i++) {
      byteNumbers[i] = byteCharacters.charCodeAt(i);
    }
    const byteArray = new Uint8Array(byteNumbers);
    const blob = new Blob([byteArray], { type: 'application/pdf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function handlePrintManifestForParcels(parcelList: Array<{
    order_number: string;
    tracking_number?: string | null;
    customer_name?: string | null;
    customer_city?: string | null;
    customer_pincode?: string | null;
    courier_name?: string | null;
  }>) {
    if (!parcelList || parcelList.length === 0) {
      alert(tx('No parcels available to generate pickup manifest.', 'मॅनिफेस्ट तयार करण्यासाठी पार्सल्स उपलब्ध नाहीत.'));
      return;
    }

    setManifestBusy(true);
    try {
      const res = await fetch('/api/shipping/manifest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parcels: parcelList.map((p) => ({
            order_number: p.order_number,
            tracking_number: p.tracking_number || '',
            customer_name: p.customer_name || 'Customer',
            customer_city: p.customer_city || '—',
            customer_pincode: p.customer_pincode || '—',
            weight_kg: 0.2,
            courier_name: p.courier_name || 'Courier',
          })),
          pickupDate: new Date().toLocaleString('en-IN', {
            timeZone: 'Asia/Kolkata',
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          }),
          transporterName: 'Shiprocket Transporter',
          pickupLocation: 'Kamothe, Navi Mumbai (410209)',
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Failed to generate manifest');
      }

      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `Pickup_Manifest_2_on_1_${Date.now()}.pdf`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (err: any) {
      alert(err.message || 'Error generating pickup manifest');
    } finally {
      setManifestBusy(false);
    }
  }

  async function handlePrintShiprocketManifestFromModal() {
    if (!srSuccessData || !srSuccessData.results) return;

    // 1. If already fetched and trimmed during booking
    if (srSuccessData.manifest_pdf_base64) {
      downloadBase64Pdf(
        srSuccessData.manifest_pdf_base64,
        `Shiprocket_Manifest_Refined_A4_${Date.now()}.pdf`
      );
      return;
    }

    // 2. Collect shipment IDs and Shiprocket order IDs
    const shipmentIds = srSuccessData.results
      .filter((r: any) => r.success && r.shipment_id)
      .map((r: any) => Number(r.shipment_id));
    const orderIds = srSuccessData.results
      .filter((r: any) => r.success && r.shiprocket_order_id)
      .map((r: any) => Number(r.shiprocket_order_id));

    if (shipmentIds.length === 0 && orderIds.length === 0) {
      alert(
        tx(
          'No booked shipment IDs found to fetch manifest.',
          'मॅनिफेस्ट मिळवण्यासाठी वैध शिपमेंट आयडी सापडले नाहीत.'
        )
      );
      return;
    }

    setManifestBusy(true);
    try {
      const res = await fetch('/api/shipping/print-center', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'generate_manifest',
          shipment_ids: shipmentIds,
          order_ids: orderIds,
        }),
      });

      const json = await res.json();
      if (!res.ok || !json.pdf_base64) {
        throw new Error(json.error || 'Failed to generate manifest PDF');
      }

      downloadBase64Pdf(
        json.pdf_base64,
        `Shiprocket_Manifest_Refined_A4_${Date.now()}.pdf`
      );
    } catch (err: any) {
      console.warn('Shiprocket manifest fetch error:', err);
      const msg = err.message || '';
      const tryFallback = confirm(
        tx(
          `Shiprocket Note: ${msg}\n\nManifests can be scheduled/downloaded from the Shiprocket dashboard, then refined via Print Center.\n\nWould you like to print the emergency sign sheet instead?`,
          `शिपरोकेट नोंद: ${msg}\n\nShiprocket डॅशबोर्डवरून पिकअप शेड्युल केल्यावर किंवा डाऊनलोड केल्यावर 'Print Center' मधून व्हाईटस्पेस कट करून प्रिंट करू शकता.\n\nआत्ता तात्पुरती साईन शीट प्रिंट करायची आहे का?`
        )
      );
      if (tryFallback) {
        handlePrintManifestForParcels(
          srSuccessData.results.map((r: any) => ({
            order_number: r.order_number,
            tracking_number: r.awb_code,
            courier_name: r.courier_name,
          }))
        );
      }
    } finally {
      setManifestBusy(false);
    }
  }

  function handlePrintManifestForSelected() {
    if (selectedIds.length === 0) return;
    const selectedEntries = entries.filter((e) => selectedIds.includes(e.id));
    handlePrintManifestForParcels(
      selectedEntries.map((e) => ({
        order_number: e.order_number,
        tracking_number: e.tracking_number,
        customer_name: e.customer_name,
        customer_city: e.customer_city,
        customer_pincode: e.customer_pincode,
        courier_name: e.notes || e.courier_partner,
      }))
    );
  }

  function handlePrintManifestForToday() {
    const todayParcels = entries.filter(
      (e) =>
        e.status !== 'pending' &&
        istDateKey(e.shipped_at || e.created_at) === pickupDate
    );
    if (todayParcels.length === 0) {
      const pickedUp = entries.filter((e) => e.status !== 'pending');
      if (pickedUp.length === 0) {
        alert(tx('No picked-up parcels found to print manifest.', 'मॅनिफेस्ट प्रिंट करण्यासाठी कोणतेही पिकअप झालेले पार्सल सापडले नाहीत.'));
        return;
      }
      handlePrintManifestForParcels(pickedUp);
      return;
    }
    handlePrintManifestForParcels(todayParcels);
  }

  async function handleBulkDelete() {
    if (selectedIds.length === 0) return;
    if (
      !window.confirm(
        tx(
          `DELETE CONFIRMATION: Permanently delete ${selectedIds.length} selected orders from Shipping Master?`,
          `सावधान: निवडलेले ${selectedIds.length} ऑर्डर्स शिपिंग मास्टरमधून कायमचे हटवायचे आहेत का?`
        )
      )
    ) {
      return;
    }
    setBulkBusy(true);
    try {
      const res = await fetch('/api/shipping/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'delete_entries', ids: selectedIds }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to delete entries');
      const idSet = new Set(selectedIds);
      setEntries((prev) => prev.filter((e) => !idSet.has(e.id)));
      setSelectedIds([]);
      beep(400, 100);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Error deleting entries');
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBulkUpdateDates(targetDateStr: string) {
    if (selectedIds.length === 0) return;
    setBulkBusy(true);
    try {
      const now = new Date();
      const [y, m, d] = targetDateStr.split('-').map(Number);
      const targetDate = new Date(y, m - 1, d, now.getHours(), now.getMinutes(), now.getSeconds());
      const shippedAtIso = targetDate.toISOString();

      const res = await fetch('/api/shipping/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_dates',
          ids: selectedIds,
          shipped_at: shippedAtIso,
          handed_to: handedToRef.current,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to update dates');

      const updatedMap = new Map((data.updated || []).map((u: ShippingEntry) => [u.id, u]));
      setEntries((prev) =>
        prev.map((e) => (updatedMap.has(e.id) ? (updatedMap.get(e.id) as ShippingEntry) : e))
      );
      setSelectedIds([]);
      setBulkDateModalOpen(false);
      beep(880, 100);
      setFeedback({
        kind: 'success',
        order: `${data.count} orders`,
        at: shippedAtIso,
        note: tx(`Pickup date updated to ${targetDateStr} ✓`, `पिकअप तारीख ${targetDateStr} वर सेट झाली ✓`),
      });
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Error updating pickup dates');
    } finally {
      setBulkBusy(false);
    }
  }

  async function handleBatchOrdersSubmit() {
    const rawTokens = batchOrdersText
      .split(/[\n,\s]+/)
      .map((t) => t.trim())
      .filter(Boolean);

    if (rawTokens.length === 0) return;

    setSubmittingBatch(true);
    try {
      const chosenDate = pickupDateRef.current;
      const todayStr = getTodayDateStr();
      let shippedAtIso: string;
      if (chosenDate && chosenDate !== todayStr) {
        const now = new Date();
        const [y, m, d] = chosenDate.split('-').map(Number);
        const customDate = new Date(y, m - 1, d, now.getHours(), now.getMinutes(), now.getSeconds());
        shippedAtIso = customDate.toISOString();
      } else {
        shippedAtIso = new Date().toISOString();
      }

      const res = await fetch('/api/shipping/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_dates',
          order_numbers: rawTokens,
          shipped_at: shippedAtIso,
          handed_to: handedToRef.current,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Batch update failed');

      if (data.updated && data.updated.length > 0) {
        const updatedMap = new Map(data.updated.map((u: ShippingEntry) => [u.id, u]));
        setEntries((prev) => {
          const remaining = prev.filter((e) => !updatedMap.has(e.id));
          return [...data.updated, ...remaining];
        });
      }

      setBatchOrdersText('');
      setIsBatchScanOpen(false);
      beep(880, 120);
      setFeedback({
        kind: 'success',
        order: `${data.count} orders`,
        at: shippedAtIso,
        note: tx(`Bulk pickup recorded (${chosenDate}) ✓`, `एकत्र पिकअप नोंद झाली (${chosenDate}) ✓`),
      });
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Batch scan error');
    } finally {
      setSubmittingBatch(false);
    }
  }

  // ─── Courier & Tracking Modal ─────────────────────────────────────────────
  function openEditModal(entry: ShippingEntry) {
    setEditingEntry(entry);
    setEditCourier(entry.courier_partner || 'shree_maruti');
    setEditDocket(entry.tracking_number || '');
    setEditShippingCost(entry.shipping_cost ? String(entry.shipping_cost) : '');
    setEditPhotoUrl(entry.docket_photo_url || '');
    setEditStatus(entry.status || (entry.shipped_at ? 'picked_up' : 'pending'));
    setEditHandedTo(entry.handed_to || '');
    setEditCustomerName(entry.customer_name || '');
    setEditCustomerMobile(entry.customer_mobile || '');

    // Extract landmark if already embedded in customer_address
    const rawAddr = entry.customer_address || '';
    const lmMatch = rawAddr.match(/(?:,\s*|\n|\s+)(?:landmark|near)\s*[:\-]\s*(.+)$/i);
    if (lmMatch) {
      setEditCustomerLandmark(lmMatch[1].trim());
      const basePart = rawAddr.slice(0, lmMatch.index).trim().replace(/,\s*$/, '');
      setEditCustomerAddress(basePart || rawAddr);
    } else {
      setEditCustomerLandmark(entry.customer_landmark || '');
      setEditCustomerAddress(rawAddr);
    }

    setEditCustomerPincode(entry.customer_pincode || '');
    const pkg = getOrderPackageSpecs(entry);
    setEditPackageSpecs(pkg);
    const parsedAmt = getOrderAmount(entry);
    setEditOrderAmount(parsedAmt ? String(parsedAmt) : '');
    if (entry.shipped_at) {
      const d = new Date(entry.shipped_at);
      const pad = (n: number) => String(n).padStart(2, '0');
      setEditShippedAt(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`);
    } else {
      setEditShippedAt('');
    }
  }

  async function handleSaveTracking() {
    if (!editingEntry) return;
    setSavingEdit(true);
    try {
      const partnerMeta = COURIER_META[editCourier];
      const trackingUrl = partnerMeta ? partnerMeta.getTrackingUrl(editDocket) : '';

      let resolvedShippedAt: string | null = editingEntry.shipped_at;
      if (editShippedAt) {
        resolvedShippedAt = new Date(editShippedAt).toISOString();
      } else if (editStatus === 'pending') {
        resolvedShippedAt = null;
      }

      // Combine base address and landmark so full delivery address is preserved for Shiprocket
      let finalAddress = editCustomerAddress.trim();
      const lm = editCustomerLandmark.trim();
      if (lm) {
        const normBase = finalAddress.toLowerCase();
        const normLm = lm.toLowerCase();
        if (!normBase.includes(normLm)) {
          const formattedLm = /^landmark\b/i.test(lm) ? lm : `Landmark: ${lm}`;
          finalAddress = finalAddress ? `${finalAddress}, ${formattedLm}` : formattedLm;
        }
      }

      const res = await fetch(`/api/shipping/${editingEntry.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          courier_partner: editCourier,
          tracking_number: editDocket.trim(),
          tracking_url: trackingUrl,
          shipping_cost: editShippingCost === '' ? null : Number(editShippingCost),
          docket_photo_url: editPhotoUrl.trim() || null,
          status: editDocket.trim() ? 'dispatched' : editStatus,
          handed_to: editHandedTo.trim() || null,
          shipped_at: resolvedShippedAt,
          customer_name: editCustomerName.trim() || null,
          customer_mobile: editCustomerMobile.trim() || null,
          customer_address: finalAddress || null,
          customer_landmark: editCustomerLandmark.trim() || null,
          customer_pincode: editCustomerPincode.trim() || null,
          order_amount: editOrderAmount
            ? parseFloat(String(editOrderAmount).replace(/,/g, '').trim())
            : null,
        }),
      });

      const updated = await res.json();
      if (!res.ok) throw new Error(updated.error || 'Failed to update tracking');

      setEntries((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      if (editingEntry) {
        updateOrderPackage(editingEntry.order_number, editPackageSpecs);
        if (editOrderAmount) {
          const parsed = parseFloat(String(editOrderAmount).replace(/,/g, '').trim());
          if (!isNaN(parsed) && parsed > 0) {
            updateOrderAmount(editingEntry.order_number, parsed);
          }
        }
      }
      setEditingEntry(null);
      beep(880, 80);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Error updating tracking');
    } finally {
      setSavingEdit(false);
    }
  }

  async function handleFileUpload(file: File) {
    if (!file) return;
    setUploadingPhoto(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/upload', { method: 'POST', body: formData });
      const data = await res.json();
      if (!res.ok || !data.url) throw new Error(data.error || 'Upload failed');
      setEditPhotoUrl(data.url);
    } catch (e) {
      alert(e instanceof Error ? e.message : 'Photo upload failed');
    } finally {
      setUploadingPhoto(false);
    }
  }

  // ─── 1-Click WhatsApp Tracking ────────────────────────────────────────────
  async function handleSendWhatsApp(entry: ShippingEntry) {
    if (!entry.courier_partner) {
      alert(
        tx(
          'Please assign a courier partner (Logistics company) before sending tracking to the customer.',
          'ग्राहकाला ट्रॅकिंग पाठवण्यापूर्वी आधी कुरिअर कंपनी निवडा.'
        )
      );
      openEditModal(entry);
      return;
    }

    const waUrl = getWhatsAppUrl(entry);
    if (!waUrl) {
      alert(
        tx(
          'Customer mobile number is missing or invalid. Please check the address.',
          'ग्राहकाचा मोबाईल नंबर उपलब्ध नाही किंवा चुकीचा आहे.'
        )
      );
      return;
    }

    // Open WhatsApp Web or Mobile App
    window.open(waUrl, '_blank');

    // Mark as sent in background
    try {
      const res = await fetch(`/api/shipping/${entry.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ whatsapp_sent: true }),
      });
      if (res.ok) {
        const updated = await res.json();
        setEntries((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      }
    } catch (err) {
      console.error('Failed to mark WhatsApp as sent:', err);
    }
  }

  // ─── Derived counts and filtering ─────────────────────────────────────────
  const todayKey = istDateKey(new Date());

  const counts = useMemo(() => {
    let pending = 0;
    let outForDelivery = 0;
    let delivered = 0;
    let rto = 0;
    let delayed = 0;
    let totalShippingCost = 0;

    for (const e of entries) {
      if (e.shipping_cost) totalShippingCost += Number(e.shipping_cost);
      const st = String(e.status || (e.shipped_at ? 'out_for_delivery' : 'pending')).toLowerCase();
      if (st === 'pending') {
        pending++;
        const elapsed = getTimeElapsed(e.printed_at || e.created_at);
        if (elapsed.hours >= 24) delayed++;
      } else if (st === 'delivered') {
        delivered++;
      } else if (st === 'rto' || st === 'undelivered') {
        rto++;
      } else {
        // Includes 'out_for_delivery', 'picked_up', 'dispatched', 'in_transit'
        outForDelivery++;
      }
    }
    return { all: entries.length, pending, outForDelivery, delivered, rto, delayed, totalShippingCost };
  }, [entries]);

  // ─── Print Bundles & Batches Clustering ───────────────────────────────────
  const bundles = useMemo<PrintBundle[]>(() => {
    // Sort all entries by timestamp (printed_at || created_at) descending
    const sorted = [...entries]
      .filter((e) => Boolean(e.printed_at || e.created_at))
      .sort((a, b) => {
        const timeA = new Date(a.printed_at || a.created_at).getTime();
        const timeB = new Date(b.printed_at || b.created_at).getTime();
        return timeB - timeA;
      });

    if (sorted.length === 0) return [];

    const clusters: ShippingEntry[][] = [];
    let currentCluster: ShippingEntry[] = [];
    let lastTime: number | null = null;
    let lastDateKey: string | null = null;

    // A bundle represents a paste/print session. Orders pasted together have near-identical timestamps.
    // 15-minute clustering window within the same calendar date.
    const CLUSTER_WINDOW_MS = 15 * 60 * 1000;

    for (const entry of sorted) {
      const rawDate = entry.printed_at || entry.created_at;
      const t = new Date(rawDate).getTime();
      const dKey = istDateKey(rawDate);

      if (
        lastTime === null ||
        (lastDateKey === dKey && Math.abs(lastTime - t) <= CLUSTER_WINDOW_MS)
      ) {
        currentCluster.push(entry);
      } else {
        if (currentCluster.length > 0) {
          clusters.push(currentCluster);
        }
        currentCluster = [entry];
      }
      lastTime = t;
      lastDateKey = dKey;
    }
    if (currentCluster.length > 0) {
      clusters.push(currentCluster);
    }

    const now = new Date();
    const todayStr = istDateKey(now);
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const yestStr = istDateKey(yesterday);

    return clusters.map((cluster, idx) => {
      const first = cluster[0];
      const rawDate = first.printed_at || first.created_at;
      const timestamp = new Date(rawDate).getTime();
      const dateKey = istDateKey(rawDate);
      const d = new Date(rawDate);

      const timeLabel = d.toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true,
        timeZone: 'Asia/Kolkata',
      });

      let dateLabel = dateKey;
      if (dateKey === todayStr) {
        dateLabel = tx('Today', 'आज');
      } else if (dateKey === yestStr) {
        dateLabel = tx('Yesterday', 'काल');
      } else {
        dateLabel = d.toLocaleDateString('en-IN', {
          day: 'numeric',
          month: 'short',
          timeZone: 'Asia/Kolkata',
        });
      }

      const count = cluster.length;
      const orderNumbers = cluster.map((e) => e.order_number);
      const sample = orderNumbers.slice(0, 3).map((n) => `#${n}`).join(', ') + (count > 3 ? '…' : '');

      return {
        id: `bundle_${dateKey}_${idx}`,
        dateKey,
        timeLabel,
        dateLabel,
        displayName: `${dateLabel}, ${timeLabel} • ${count} ${count === 1 ? 'order' : 'orders'} (${sample})`,
        orderIds: cluster.map((e) => e.id),
        orderNumbers,
        count,
        timestamp,
      };
    });
  }, [entries, isMr]);

  const entryBundleMap = useMemo(() => {
    const map = new Map<string, PrintBundle>();
    for (const b of bundles) {
      for (const id of b.orderIds) {
        map.set(id, b);
      }
    }
    return map;
  }, [bundles]);

  // Bundles filtered according to current date filter if active
  const filteredBundles = useMemo(() => {
    if (!filterDate) return bundles;
    return bundles.filter((b) => b.dateKey === filterDate);
  }, [bundles, filterDate]);

  function handleSelectBundle(bundleId: string) {
    setSelectedBundleId(bundleId);
    if (!bundleId) return;

    // Special: if "all_date", select all orders for this date
    if (bundleId.startsWith('all_date_')) {
      const targetDate = bundleId.replace('all_date_', '');
      const dateEntries = entries.filter((e) => {
        const rawDate = e.printed_at || e.created_at;
        return istDateKey(rawDate) === targetDate;
      });
      setSelectedIds(dateEntries.map((e) => e.id));
      beep(880, 80);
      setFeedback({
        kind: 'success',
        order: `${dateEntries.length} orders`,
        note: tx(
          `All ${dateEntries.length} orders on ${targetDate} auto-selected ✓ Ready to Bulk Print or Update Date`,
          `${targetDate} वरील सर्व ${dateEntries.length} ऑर्डर्स निवडल्या ✓ आता पुन्हा प्रिंट करा किंवा पिकअप तारीख बदला`
        ),
      });
      return;
    }

    const bundle = bundles.find((b) => b.id === bundleId);
    if (bundle) {
      // Auto-select all orders in this bundle according to user request!
      setSelectedIds(bundle.orderIds);
      if (!filterDate) setFilterDate(bundle.dateKey);
      beep(880, 80);
      setFeedback({
        kind: 'success',
        order: `${bundle.count} orders`,
        at: new Date(bundle.timestamp).toISOString(),
        note: tx(
          `Bundle auto-selected: ${bundle.count} orders (${bundle.dateLabel}, ${bundle.timeLabel}) ✓ Ready to Bulk Print or Update Date`,
          `बंडल निवडले: ${bundle.count} ऑर्डर्स (${bundle.dateLabel}, ${bundle.timeLabel}) ✓ आता पुन्हा प्रिंट करा किंवा पिकअप तारीख बदला`
        ),
      });
    }
  }

  // ─── Multi-Order Search Parsing & Diagnostics ─────────────────────────────
  const parsedSearch = useMemo(() => {
    const trimmed = (search || '').trim();
    if (!trimmed) {
      return { raw: '', isMulti: false, tokens: [] as string[], tokenSet: new Set<string>(), rawQuery: '' };
    }

    const hasDelimiter = /[,\n\r;\t]/.test(trimmed);
    let rawList: string[] = [];

    if (hasDelimiter) {
      rawList = trimmed
        .split(/[,\n\r;\t]+/)
        .flatMap((part) => part.split(/\s+/))
        .map((t) => t.trim().toLowerCase().replace(/^#/, ''))
        .filter(Boolean);
    } else {
      const spaceParts = trimmed
        .split(/\s+/)
        .map((t) => t.trim().toLowerCase().replace(/^#/, ''))
        .filter(Boolean);

      // If multiple space-separated tokens and all are numbers or order-like (e.g. 14763 14789 14793)
      const isMultiOrder =
        spaceParts.length > 1 &&
        spaceParts.every((t) => /^\d+$/.test(t) || /^ord/i.test(t) || t.length >= 4);

      if (isMultiOrder) {
        rawList = spaceParts;
      } else {
        rawList = [trimmed.toLowerCase().replace(/^#/, '')];
      }
    }

    const isMulti = rawList.length > 1;
    const tokenSet = new Set(rawList);

    return {
      raw: trimmed,
      isMulti,
      tokens: rawList,
      tokenSet,
      rawQuery: trimmed.toLowerCase(),
    };
  }, [search]);

  // Track matched vs missing tokens for multi-search diagnostic feedback
  const multiSearchStats = useMemo(() => {
    if (!parsedSearch.isMulti || parsedSearch.tokens.length === 0) {
      return null;
    }

    const matchedTokens = new Set<string>();
    const matchedOrderIds: string[] = [];

    entries.forEach((e) => {
      const cleanOrder = e.order_number.toLowerCase().replace(/^#/, '');
      const cleanTrack = (e.tracking_number || '').toLowerCase().replace(/^#/, '');

      parsedSearch.tokens.forEach((t) => {
        if (cleanOrder === t || (cleanTrack && cleanTrack === t)) {
          matchedTokens.add(t);
          if (!matchedOrderIds.includes(e.id)) {
            matchedOrderIds.push(e.id);
          }
        }
      });
    });

    const missingTokens = parsedSearch.tokens.filter((t) => !matchedTokens.has(t));

    return {
      totalRequested: parsedSearch.tokens.length,
      matchedCount: matchedTokens.size,
      matchedOrderIds,
      missingTokens,
      allMatched: missingTokens.length === 0,
    };
  }, [parsedSearch, entries]);

  // Auto-select all matched orders when a multi-order list is entered/pasted
  const lastAutoSelectedQueryRef = useRef<string>('');
  useEffect(() => {
    if (
      parsedSearch.isMulti &&
      multiSearchStats &&
      multiSearchStats.matchedOrderIds.length > 0 &&
      lastAutoSelectedQueryRef.current !== parsedSearch.raw
    ) {
      lastAutoSelectedQueryRef.current = parsedSearch.raw;
      setSelectedIds((prev) => Array.from(new Set([...prev, ...multiSearchStats.matchedOrderIds])));
    }
  }, [parsedSearch.raw, multiSearchStats]);

  const visible = useMemo(() => {
    const { isMulti, tokens, tokenSet, rawQuery } = parsedSearch;

    return entries.filter((e) => {
      // 1. If Multi-Order search: Match exact order numbers or tracking numbers
      if (isMulti) {
        const cleanOrder = e.order_number.toLowerCase().replace(/^#/, '');
        const cleanTrack = (e.tracking_number ?? '').toLowerCase().replace(/^#/, '');

        const matched = tokenSet.has(cleanOrder) || (cleanTrack && tokenSet.has(cleanTrack));
        if (!matched) return false;

        // Respect status tab filter if the user clicks a tab (e.g. 'pending', 'out_for_delivery', 'delivered')
        const effectiveStatus = String(e.status || (e.shipped_at ? 'out_for_delivery' : 'pending')).toLowerCase();
        if (statusTab !== 'all') {
          if (statusTab === 'pending' && effectiveStatus !== 'pending') return false;
          if (statusTab === 'out_for_delivery' && !['out_for_delivery', 'picked_up', 'dispatched', 'in_transit'].includes(effectiveStatus)) return false;
          if (statusTab === 'delivered' && effectiveStatus !== 'delivered') return false;
          if (statusTab === 'rto' && effectiveStatus !== 'rto' && effectiveStatus !== 'undelivered') return false;
        }

        return true;
      }

      // 2. Standard single search & filter pipeline
      const effectiveStatus = String(e.status || (e.shipped_at ? 'out_for_delivery' : 'pending')).toLowerCase();
      if (statusTab !== 'all') {
        if (statusTab === 'pending' && effectiveStatus !== 'pending') return false;
        if (statusTab === 'out_for_delivery' && !['out_for_delivery', 'picked_up', 'dispatched', 'in_transit'].includes(effectiveStatus)) return false;
        if (statusTab === 'delivered' && effectiveStatus !== 'delivered') return false;
        if (statusTab === 'rto' && effectiveStatus !== 'rto' && effectiveStatus !== 'undelivered') return false;
      }

      // Courier filter
      if (filterCourier !== 'all') {
        const meta = resolveCourierMeta(e.courier_partner, e.notes);
        if (meta.id !== filterCourier && e.courier_partner !== filterCourier) return false;
      }

      // Date filter
      const dateTarget = e.shipped_at || e.printed_at || e.created_at;
      if (filterDate && istDateKey(dateTarget) !== filterDate) return false;

      // Bundle filter
      if (selectedBundleId && !selectedBundleId.startsWith('all_date_')) {
        const bundle = bundles.find((b) => b.id === selectedBundleId);
        if (bundle && !bundle.orderIds.includes(e.id)) return false;
      }

      // Search query across order number, customer name, mobile, docket, handed_to, notes
      if (!rawQuery) return true;
      const cleanOrder = e.order_number.toLowerCase().replace(/^#/, '');
      return (
        e.order_number.toLowerCase().includes(rawQuery) ||
        cleanOrder.includes(rawQuery) ||
        (e.customer_name ?? '').toLowerCase().includes(rawQuery) ||
        (e.customer_mobile ?? '').includes(rawQuery) ||
        (e.tracking_number ?? '').toLowerCase().includes(rawQuery) ||
        (e.handed_to ?? '').toLowerCase().includes(rawQuery) ||
        (e.notes ?? '').toLowerCase().includes(rawQuery)
      );
    });
  }, [entries, statusTab, filterCourier, filterDate, parsedSearch, selectedBundleId, bundles]);

  function exportCsv() {
    const esc = (v: string | null | undefined) => `"${(v ?? '').replace(/"/g, '""')}"`;
    const rows = [
      [
        'Order No',
        'Status',
        'Customer Name',
        'Customer Mobile',
        'City',
        'Pincode',
        'Courier Partner',
        'Docket / Tracking No',
        'Box Preset',
        'Dimensions (cm)',
        'Weight (kg)',
        'Order Amount (₹)',
        'Shipping Cost (₹)',
        'Tracking URL',
        'Shipped / Pickup At',
        'Printed At',
        'Handed To',
        'WhatsApp Sent',
      ],
    ];

    for (const e of visible) {
      let courierName = resolveCourierMeta(e.courier_partner, e.notes).name;
      if (e.notes && e.notes.includes('Shiprocket:')) {
        const extracted = e.notes.replace(/.*Shiprocket:\s*/i, '').split('|')[0].trim();
        if (extracted) courierName = extracted;
      }
      const pkg = getOrderPackageSpecs(e);
      const amt = getOrderAmount(e);
      rows.push([
        e.order_number,
        e.status || 'pending',
        e.customer_name ?? '',
        e.customer_mobile ?? '',
        e.customer_city ?? '',
        e.customer_pincode ?? '',
        courierName,
        e.tracking_number ?? '',
        pkg.preset_id || 'medium',
        `${pkg.length}x${pkg.breadth}x${pkg.height}`,
        String(pkg.weight_kg),
        amt ? `₹${amt}` : '',
        e.shipping_cost ? `₹${e.shipping_cost}` : '',
        e.tracking_url ?? '',
        e.shipped_at ? formatShippedAt(e.shipped_at) : '',
        e.printed_at ? formatShippedAt(e.printed_at) : '',
        e.handed_to ?? '',
        e.whatsapp_sent ? 'Yes' : 'No',
      ]);
    }
    const csv = rows.map((r) => r.map(esc).join(',')).join('\r\n');
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `shubhangi-shipping-master-${statusTab}-${filterDate || todayKey}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const tableMissing = /shipping_master/i.test(loadError);

  // ─── Fullscreen Reprint View ──────────────────────────────────────────────
  if (reprintModalOpen && reprintOrders.length > 0) {
    return (
      <ShippingPrintPreview
        orders={reprintOrders}
        backLabel={tx('← Back to Shipping Master', '← शिपिंग मास्टरवर परत जा')}
        onBack={() => setReprintModalOpen(false)}
        onClear={() => {
          setReprintModalOpen(false);
          setSelectedIds([]);
        }}
      />
    );
  }

  // ─── UI ───────────────────────────────────────────────────────────────────
  return (
    <div className="max-w-6xl mx-auto space-y-6 pb-20">
      {/* Header Banner */}
      <div className="bg-gradient-to-r from-charcoal via-charcoal/95 to-charcoal/90 text-ivory p-5 sm:p-7 rounded-3xl shadow-lg border border-white/10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-gold/20 text-gold text-[11px] font-semibold border border-gold/30">
            <Truck className="w-3.5 h-3.5" />
            {tx('Dispatch & Tracking Command Center', 'डिस्पॅच आणि ट्रॅकिंग व्यवस्थापन')}
          </div>
          <h1 className="font-serif text-2xl sm:text-3xl font-bold text-white tracking-tight">
            {tx('Order Shipping Master', 'ऑर्डर शिपिंग मास्टर')}
          </h1>
          <p className="text-sm text-ivory/80 max-w-2xl leading-relaxed">
            {tx(
              'Automated Shiprocket dispatch, 2-in-1 pickup manifests, and live milestone delivery tracking. Record courier handovers with exact timestamps for complete staff accountability.',
              'शिपरॉकेट ऑटोमेटेड डिस्पॅच, २-इन-१ पिकअप मॅनिफेस्ट आणि लाईव्ह डिलिव्हरी ट्रॅकिंग. पार्सल कुरिअरकडे दिल्याची अचूक वेळ नोंदवून पूर्ण जबाबदारी ठेवा.'
            )}
          </p>
        </div>

        {/* Counter KPI Cards */}
        <div className="flex flex-col sm:items-end gap-3">
          <div className="flex items-center gap-2 flex-wrap self-start sm:self-auto">
            <button
              type="button"
              disabled={manifestBusy}
              onClick={handlePrintManifestForToday}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 text-white text-xs font-bold transition-all shadow-sm cursor-pointer disabled:opacity-50"
              title={tx('Generate 2-in-1 A4 portrait pickup manifest for delivery person signature', 'डिलिव्हरी बॉयच्या सहीसाठी २-इन-१ A4 मॅनिफेस्ट प्रिंट करा')}
            >
              {manifestBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
              <span>{tx('Print Manifest (2-in-1 A4)', 'मॅनिफेस्ट प्रिंट (२-इन-१)')}</span>
            </button>

            <button
              type="button"
              onClick={() => setCropModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gold text-charcoal hover:bg-gold-light text-xs font-bold transition-all shadow-sm cursor-pointer"
              title={tx('Upload Shiprocket combined PDF to auto-crop and tile 8 labels on A4', 'शिपरोकेट PDF लेबल्स A4 शीटवर ८ क्रॉप करा')}
            >
              <Scissors className="w-3.5 h-3.5 text-charcoal" />
              <span>{tx('Crop Labels (8-on-1)', 'लेबल्स क्रॉप करा (८-ऑन-१)')}</span>
            </button>

            <a
              href="/admin/print-center"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-700 hover:bg-purple-600 text-white text-xs font-bold transition-all shadow-sm cursor-pointer"
              title={tx('Open dedicated Print Center for 8-on-1 label tiling and whitespace-removed manifest combining', '८-ऑन-१ लेबल्स आणि झिरो-वेस्ट मॅनिफेस्टसाठी प्रिंट सेंटर उघडा')}
            >
              <Printer className="w-3.5 h-3.5 text-white" />
              <span>{tx('Print Center', 'प्रिंट सेंटर')}</span>
            </a>

            <button
              type="button"
              disabled={srSyncing}
              onClick={handleSyncShiprocketTracking}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold transition-all shadow-sm cursor-pointer disabled:opacity-50"
              title={tx('Sync real-time delivery and transit milestones from Shiprocket', 'शिपरॉकेटवरून लाईव्ह ट्रॅकिंग आणि डिलिव्हरी स्टेटस रिफ्रेश करा')}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${srSyncing ? 'animate-spin' : ''}`} />
              <span>{srSyncing ? tx('Syncing...', 'सिंक होत आहे...') : tx('Sync Live Tracking', 'सिंक ट्रॅकिंग')}</span>
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-4 gap-2.5">
            <div className="bg-white/10 backdrop-blur-xs rounded-2xl p-2.5 text-center border border-white/10 min-w-[85px]">
              <div className="text-lg font-bold text-amber-300 leading-none">{counts.pending}</div>
              <div className="text-[10px] uppercase tracking-wider text-ivory/70 mt-1">
                {tx('Pending Handover', 'पिकअप बाकी')}
              </div>
              {counts.delayed > 0 && (
                <span className="inline-block mt-0.5 text-[8px] px-1 py-0.2 rounded bg-red-500/30 text-red-200 border border-red-400/40 font-semibold">
                  {counts.delayed} !
                </span>
              )}
            </div>

            <div className="bg-white/10 backdrop-blur-xs rounded-2xl p-2.5 text-center border border-white/10 min-w-[85px]">
              <div className="text-lg font-bold text-indigo-300 leading-none">{counts.outForDelivery}</div>
              <div className="text-[10px] uppercase tracking-wider text-ivory/70 mt-1">
                {tx('Out for Delivery', 'कुरिअरकडे दिले')}
              </div>
            </div>

            <div className="bg-white/10 backdrop-blur-xs rounded-2xl p-2.5 text-center border border-white/10 min-w-[85px]">
              <div className="text-lg font-bold text-emerald-400 leading-none">{counts.delivered}</div>
              <div className="text-[10px] uppercase tracking-wider text-ivory/70 mt-1">
                {tx('Delivered', 'डिलिव्हर झाले')}
              </div>
            </div>

            <div className="bg-white/10 backdrop-blur-xs rounded-2xl p-2.5 text-center border border-white/10 min-w-[85px]">
              <div className="text-lg font-bold text-gold leading-none font-mono">
                ₹{counts.totalShippingCost.toLocaleString('en-IN')}
              </div>
              <div className="text-[10px] uppercase tracking-wider text-ivory/70 mt-1 font-semibold">
                {tx('Total Cost', 'एकूण खर्च')}
              </div>
            </div>
          </div>
        </div>
      </div>

      {tableMissing && (
        <div className="bg-amber-50 border border-amber-300 text-amber-900 rounded-2xl p-4 text-sm space-y-2">
          <div className="font-semibold flex items-center gap-2">
            <AlertTriangle className="w-4 h-4 text-amber-600" />
            {tx('Database upgrade needed', 'डेटाबेस अपडेट आवश्यक')}
          </div>
          <p>
            {tx(
              'Open Supabase → SQL Editor, run the updated script from supabase/shipping_master.sql to enable customer details, courier partners, and tracking fields. Then reload this page.',
              'Supabase → SQL Editor उघडा आणि supabase/shipping_master.sql मधील स्क्रिप्ट Run करा. त्यानंतर हे पेज रिलोड करा.'
            )}
          </p>
        </div>
      )}

      {/* Pickup Scanning Card */}
      <div className="bg-white rounded-3xl border border-border-warm shadow-sm p-5 sm:p-7 space-y-5">
        <div className="flex items-center justify-between flex-wrap gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gold/15 flex items-center justify-center text-gold">
              <ScanLine className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-charcoal">
                {tx('Scan Pickup Labels', 'पिकअप लेबल्स स्कॅन करा')}
              </h2>
              <p className="text-xs text-charcoal-light">
                {tx(
                  'Scan the order QR when handing parcels to delivery partner. Marks status as Picked Up automatically.',
                  'डिलिव्हरी पार्टनरकडे पार्सल देताना लेबल्सवरील QR स्कॅन करा. आपोआप पिकअप नोंद होईल.'
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={toggleCamera}
            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs sm:text-sm font-semibold transition-colors shadow-xs ${
              cameraOn ? 'bg-red-600 text-white hover:bg-red-700' : 'bg-gold text-white hover:bg-gold/90'
            }`}
          >
            {cameraOn ? <CameraOff className="w-4 h-4" /> : <Camera className="w-4 h-4" />}
            {cameraOn ? tx('Stop Camera', 'कॅमेरा बंद करा') : tx('Start Camera Scan', 'कॅमेरा स्कॅन सुरू करा')}
          </button>
        </div>

        {cameraError && (
          <p className="text-xs sm:text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
            {cameraError}
          </p>
        )}

        {/* Video stream container for html5-qrcode */}
        <div
          id="qr-reader"
          className={cameraOn ? 'w-full max-w-sm mx-auto rounded-2xl overflow-hidden border-2 border-gold/50 shadow-md' : 'hidden'}
        />

        {/* Result banner */}
        {feedback && (
          <div
            role="status"
            className={`flex items-start gap-3 rounded-2xl px-4 py-3 border ${
              feedback.kind === 'success'
                ? 'bg-emerald-50 border-emerald-300 text-emerald-900'
                : feedback.kind === 'duplicate'
                ? 'bg-amber-50 border-amber-300 text-amber-900'
                : 'bg-red-50 border-red-300 text-red-900'
            }`}
          >
            {feedback.kind === 'success' && <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />}
            {feedback.kind === 'duplicate' && <AlertTriangle className="w-5 h-5 text-amber-600 flex-shrink-0 mt-0.5" />}
            {feedback.kind === 'error' && <XCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />}
            <div className="text-xs sm:text-sm">
              {feedback.kind === 'success' && (
                <>
                  <div className="font-bold">
                    {tx('Order', 'ऑर्डर')} #{feedback.order} {tx('marked Picked Up ✓', 'पिकअप नोंदवला ✓')}
                  </div>
                  <div className="text-emerald-700">{formatShippedAt(feedback.at)}</div>
                </>
              )}
              {feedback.kind === 'duplicate' && (
                <>
                  <div className="font-bold">
                    {tx('Order', 'ऑर्डर')} #{feedback.order} {tx('was already scanned', 'आधीच स्कॅन केला आहे')}
                  </div>
                  <div className="text-amber-800">
                    {tx('Scanned at', 'स्कॅन वेळ')}: {formatShippedAt(feedback.at)}
                  </div>
                </>
              )}
              {feedback.kind === 'error' && (
                <>
                  <div className="font-bold">{tx('Could not save', 'सेव्ह होऊ शकले नाही')}</div>
                  <div>{feedback.message}</div>
                </>
              )}
            </div>
          </div>
        )}

        {/* Pickup Date Control (Defaults to ongoing today date, supports back-dating) */}
        <div className="bg-ivory/60 border border-border-warm rounded-2xl p-3.5 space-y-2.5">
          <div className="flex items-center justify-between flex-wrap gap-2">
            <div className="flex items-center gap-2">
              <Calendar className="w-4 h-4 text-gold" />
              <span className="text-xs font-bold text-charcoal">
                {tx('Pickup Date', 'पिकअप तारीख')}:
              </span>
              <span className="text-[11px] text-charcoal-light">
                {tx('(Current date selected by default)', '(चालू तारीख आपोआप निवडलेली आहे)')}
              </span>
            </div>

            {isBackDated ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-100 text-amber-900 border border-amber-300">
                <AlertTriangle className="w-3 h-3 text-amber-600" />
                <span>{tx(`Back-dating to: ${pickupDate}`, `मागील तारीख: ${pickupDate}`)}</span>
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                <span>{tx('Today (Ongoing Date)', 'चालू तारीख')}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              onClick={() => setPickupDate(getTodayDateStr())}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all flex items-center gap-1.5 ${
                !isBackDated
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'bg-white border border-border-warm text-charcoal hover:bg-ivory'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{tx('Today (चालू तारीख)', 'आजची तारीख (चालू)')}</span>
            </button>

            <button
              type="button"
              onClick={() => setPickupDate(getYesterdayDateStr())}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                pickupDate === getYesterdayDateStr()
                  ? 'bg-amber-600 text-white shadow-xs'
                  : 'bg-white border border-border-warm text-charcoal hover:bg-ivory'
              }`}
            >
              <span>{tx('Yesterday (काल)', 'काल')}</span>
            </button>

            <div className="flex items-center gap-1.5 ml-auto sm:ml-0">
              <span className="text-[11px] font-semibold text-charcoal-light">{tx('Select Date:', 'तारीख निवडा:')}</span>
              <input
                type="date"
                value={pickupDate}
                onChange={(e) => setPickupDate(e.target.value || getTodayDateStr())}
                max={getTodayDateStr()}
                className="px-2.5 py-1 text-xs rounded-xl border border-border-warm bg-white font-mono text-charcoal focus:outline-none focus:border-gold"
              />
              {isBackDated && (
                <button
                  type="button"
                  onClick={() => setPickupDate(getTodayDateStr())}
                  className="text-[11px] text-amber-700 hover:text-amber-900 underline font-semibold ml-1"
                >
                  {tx('Reset to Today', 'आजवर रिसेट करा')}
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Manual scanner / hardware barcode entry */}
        <form onSubmit={handleManualSubmit} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-3 items-end pt-1">
          <div>
            <label htmlFor="manual-order" className="block text-xs font-semibold text-charcoal-light mb-1">
              {tx('Order No. (scan with barcode gun or type)', 'ऑर्डर नं. (स्कॅन गन वापरा किंवा टाईप करा)')}
            </label>
            <input
              id="manual-order"
              value={manualCode}
              onChange={(e) => setManualCode(e.target.value)}
              inputMode="numeric"
              autoComplete="off"
              placeholder="e.g. 14257"
              className="w-full border border-border-warm rounded-xl px-3.5 py-2.5 text-sm bg-ivory/50 focus:outline-none focus:border-gold focus:ring-2 focus:ring-gold/20"
            />
          </div>
          <div>
            <label htmlFor="handed-to" className="block text-xs font-semibold text-charcoal-light mb-1">
              {tx('Delivery Person / Carrier (saved)', 'डिलिव्हरी व्यक्तीचे नाव')}
            </label>
            <input
              id="handed-to"
              value={handedTo}
              onChange={(e) => setHandedTo(e.target.value)}
              placeholder={tx('e.g. Mahesh / Maruti Boy', 'उदा. महेश / मारुती बॉय')}
              className="w-full border border-border-warm rounded-xl px-3.5 py-2.5 text-sm bg-ivory/50 focus:outline-none focus:border-gold focus:ring-2 focus:ring-gold/20"
            />
          </div>
          <button
            type="submit"
            disabled={!manualCode.trim() || submitting}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-charcoal text-white text-sm font-semibold hover:bg-charcoal/90 disabled:opacity-40 transition-colors shadow-xs"
          >
            {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <PackageCheck className="w-4 h-4" />}
            {tx('Mark Picked Up', 'पिकअप नोंदवा')}
          </button>
        </form>

        {/* Batch Multi-Scan & Bulk Date Update Drawer */}
        <div className="pt-2 border-t border-border-warm">
          <button
            type="button"
            onClick={() => setIsBatchScanOpen(!isBatchScanOpen)}
            className="inline-flex items-center gap-2 text-xs font-bold text-gold hover:text-gold/80 transition-colors"
          >
            <Layers className="w-4 h-4" />
            <span>
              {isBatchScanOpen
                ? tx('▲ Hide Batch / Bulk Scanner', '▲ बल्क स्कॅनर लपवा')
                : tx('⚡ Bulk Scan / Multi-Order Date Update (Continuous Barcodes)', '⚡ बल्क स्कॅन / एकाच वेळी अनेक ऑर्डर्सची तारीख बदला')}
            </span>
          </button>

          {isBatchScanOpen && (
            <div className="mt-3 p-4 rounded-2xl bg-ivory/60 border border-border-warm space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className="text-xs font-semibold text-charcoal">
                  {tx(
                    'Scan multiple barcodes continuously or paste order numbers:',
                    'सतत बारकोड स्कॅन करा किंवा ऑर्डर्स क्रमांक पेस्ट करा:'
                  )}
                </span>
                <span className="text-[11px] text-charcoal-light">
                  {tx('Target Pickup Date', 'पिकअप तारीख')}:{' '}
                  <strong className="text-gold font-mono font-bold">{pickupDate}</strong>
                </span>
              </div>

              <textarea
                rows={3}
                value={batchOrdersText}
                onChange={(e) => setBatchOrdersText(e.target.value)}
                placeholder={tx(
                  'Scan barcodes or paste numbers separated by newlines, commas, or spaces (e.g. 14526, 14530, 14531)...',
                  'बारकोड स्कॅन करा किंवा ऑर्डर्स क्रमांक टाका (उदा. 14526, 14530, 14531)...'
                )}
                className="w-full border border-border-warm rounded-xl p-3 text-xs font-mono bg-white focus:outline-none focus:border-gold"
              />

              <div className="flex items-center justify-between flex-wrap gap-2">
                <span className="text-[11px] text-charcoal-light font-mono font-semibold">
                  {batchOrdersText.split(/[\n,\s]+/).filter(Boolean).length}{' '}
                  {tx('order(s) entered', 'ऑर्डर्स आढळल्या')}
                </span>

                <button
                  type="button"
                  onClick={handleBatchOrdersSubmit}
                  disabled={submittingBatch || !batchOrdersText.trim()}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-charcoal text-white text-xs font-bold hover:bg-charcoal/90 disabled:opacity-40 transition-all shadow-xs"
                >
                  {submittingBatch ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <PackageCheck className="w-3.5 h-3.5 text-gold" />
                  )}
                  <span>
                    {tx(
                      `Bulk Update Pickup Dates to ${pickupDate}`,
                      `या सर्व ऑर्डर्सची तारीख ${pickupDate} वर सेट करा`
                    )}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Main Records Table Card */}
      <div className="bg-white rounded-3xl border border-border-warm shadow-sm overflow-hidden">
        {/* Pipeline Stage Tabs */}
        <div className="border-b border-border-warm bg-ivory/40 p-2 sm:p-3 flex items-center justify-between flex-wrap gap-2">
          <div className="flex items-center gap-1.5 overflow-x-auto py-1">
            <button
              onClick={() => setStatusTab('all')}
              className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-semibold transition-colors flex items-center gap-1.5 ${
                statusTab === 'all'
                  ? 'bg-charcoal text-white shadow-xs'
                  : 'bg-white text-charcoal-light hover:text-charcoal border border-border-warm'
              }`}
            >
              <span>{tx('All Orders', 'सर्व ऑर्डर्स')}</span>
              <span className="text-[11px] px-1.5 py-0.2 rounded-full bg-black/10 text-inherit font-bold">
                {counts.all}
              </span>
            </button>

            <button
              onClick={() => setStatusTab('pending')}
              className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-semibold transition-colors flex items-center gap-1.5 ${
                statusTab === 'pending'
                  ? 'bg-amber-500 text-white shadow-xs'
                  : 'bg-white text-charcoal-light hover:text-charcoal border border-border-warm'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              <span>{tx('🟡 Pending Handover', '🟡 पिकअप बाकी')}</span>
              <span className="text-[11px] px-1.5 py-0.2 rounded-full bg-black/10 text-inherit font-bold">
                {counts.pending}
              </span>
              {counts.delayed > 0 && (
                <span className="text-[10px] px-1 rounded bg-red-600 text-white font-bold">
                  {counts.delayed}!
                </span>
              )}
            </button>

            <button
              onClick={() => setStatusTab('out_for_delivery')}
              className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-semibold transition-colors flex items-center gap-1.5 ${
                statusTab === 'out_for_delivery'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'bg-white text-charcoal-light hover:text-charcoal border border-border-warm'
              }`}
            >
              <Truck className="w-3.5 h-3.5" />
              <span>{tx('🚚 Out for Delivery / Shipped', '🚚 कुरिअरकडे दिले / डिस्पॅच')}</span>
              <span className="text-[11px] px-1.5 py-0.2 rounded-full bg-black/10 text-inherit font-bold">
                {counts.outForDelivery}
              </span>
            </button>

            <button
              onClick={() => setStatusTab('delivered')}
              className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-semibold transition-colors flex items-center gap-1.5 ${
                statusTab === 'delivered'
                  ? 'bg-emerald-600 text-white shadow-xs'
                  : 'bg-white text-charcoal-light hover:text-charcoal border border-border-warm'
              }`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>{tx('✅ Delivered', '✅ डिलिव्हर झाले')}</span>
              <span className="text-[11px] px-1.5 py-0.2 rounded-full bg-black/10 text-inherit font-bold">
                {counts.delivered}
              </span>
            </button>

            {counts.rto > 0 && (
              <button
                onClick={() => setStatusTab('rto')}
                className={`px-3 py-1.5 rounded-xl text-xs sm:text-sm font-semibold transition-colors flex items-center gap-1.5 ${
                  statusTab === 'rto'
                    ? 'bg-rose-600 text-white shadow-xs'
                    : 'bg-white text-charcoal-light hover:text-charcoal border border-border-warm'
                }`}
              >
                <AlertCircle className="w-3.5 h-3.5" />
                <span>{tx('⚠️ RTO / Undelivered', '⚠️ रिटर्न आले')}</span>
                <span className="text-[11px] px-1.5 py-0.2 rounded-full bg-black/10 text-inherit font-bold">
                  {counts.rto}
                </span>
              </button>
            )}
          </div>

          <button
            onClick={loadEntries}
            title={tx('Reload data', 'डेटा रिफ्रेश करा')}
            className="p-1.5 rounded-lg border border-border-warm text-charcoal-light hover:text-charcoal hover:bg-white"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>

        {/* Filters and search bar */}
        <div className="p-4 sm:p-5 border-b border-border-warm flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* Search */}
            <div className="relative min-w-[260px] sm:min-w-[340px] md:min-w-[420px]">
              <Search className="w-4 h-4 text-charcoal-light absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onPaste={(e) => {
                  const pasted = e.clipboardData.getData('text');
                  if (pasted && (pasted.includes('\n') || pasted.includes(',') || pasted.trim().split(/\s+/).length > 1)) {
                    e.preventDefault();
                    const cleanTokens = pasted
                      .split(/[\n,\r;\t]+/)
                      .flatMap((p) => p.split(/\s+/))
                      .map((s) => s.trim().replace(/^#/, ''))
                      .filter(Boolean);
                    setSearch(cleanTokens.join(', '));
                  }
                }}
                placeholder={tx('Search Order(s), Mobile, Docket (paste list with commas/space/newlines)…', 'ऑर्डर(्स), मोबाईल, डॉकेट शोधा किंवा यादी पेस्ट करा…')}
                className="w-full pl-9 pr-16 py-2 text-xs sm:text-sm border border-border-warm rounded-xl focus:outline-none focus:border-gold bg-white"
              />
              <div className="absolute right-2 top-1/2 -translate-y-1/2 flex items-center gap-1">
                {search && (
                  <button
                    type="button"
                    onClick={() => setSearch('')}
                    title={tx('Clear search', 'शोध पुसा')}
                    className="p-1 text-charcoal-light hover:text-charcoal rounded-lg hover:bg-ivory transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setMultiSearchOpen(!multiSearchOpen)}
                  title={tx('Paste multi-line order list', 'मल्टी-लाइन ऑर्डर यादी पेस्ट करा')}
                  className={`p-1.5 rounded-lg border transition-all text-xs font-semibold cursor-pointer ${
                    multiSearchOpen
                      ? 'bg-gold text-charcoal border-gold shadow-2xs'
                      : 'border-border-warm text-charcoal-light hover:text-charcoal hover:border-gold'
                  }`}
                >
                  <ClipboardList className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Multi-Line List Paste Drawer */}
            {multiSearchOpen && (
              <div className="w-full mt-2 p-3 sm:p-4 bg-ivory/80 border border-gold/40 rounded-2xl space-y-2 shadow-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-charcoal flex items-center gap-1.5">
                    <ClipboardList className="w-4 h-4 text-gold" />
                    {tx('Paste List of Order Numbers to Fetch & Select:', 'ऑर्डर क्रमांकांची यादी पेस्ट करा:')}
                  </span>
                  <span className="text-[11px] text-charcoal-light font-mono font-semibold">
                    {pasteInputText.split(/[\n,\r;\s]+/).filter(Boolean).length} {tx('orders in box', 'ऑर्डर्स बॉक्समध्ये')}
                  </span>
                </div>
                <textarea
                  rows={4}
                  value={pasteInputText}
                  onChange={(e) => setPasteInputText(e.target.value)}
                  placeholder={`14763\n14789\n14793\n14794\n... ${tx('(separated by newlines, commas, or spaces)', '(नवीन ओळी, स्वल्पविराम किंवा स्पेसने वेगळे करा)')}`}
                  className="w-full p-2.5 text-xs font-mono bg-white border border-border-warm rounded-xl focus:outline-none focus:border-gold"
                />
                <div className="flex items-center justify-between flex-wrap gap-2 pt-1">
                  <span className="text-[11px] text-charcoal-light">
                    {tx('Tip: Orders are automatically fetched and selected for instant bulk processing.', 'टीप: ऑर्डर्स आपोआप शोधून निवडल्या जातील.')}
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const clean = pasteInputText
                          .split(/[\n,\r;\t]+/)
                          .flatMap((p) => p.split(/\s+/))
                          .map((s) => s.trim().replace(/^#/, ''))
                          .filter(Boolean)
                          .join(', ');
                        setSearch(clean);
                        setMultiSearchOpen(false);
                      }}
                      disabled={!pasteInputText.trim()}
                      className="px-3.5 py-1.5 rounded-xl bg-charcoal text-white text-xs font-bold hover:bg-charcoal/90 disabled:opacity-40 transition-all shadow-xs cursor-pointer"
                    >
                      {tx('Fetch & Select Orders', 'शोधा व निवडा')}
                    </button>
                    <button
                      type="button"
                      onClick={() => setMultiSearchOpen(false)}
                      className="text-xs text-charcoal-light hover:text-charcoal px-2 py-1 cursor-pointer"
                    >
                      {tx('Close', 'बंद करा')}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Courier filter */}
            <select
              value={filterCourier}
              onChange={(e) => setFilterCourier(e.target.value)}
              className="text-xs sm:text-sm border border-border-warm rounded-xl px-3 py-2 bg-white text-charcoal focus:outline-none focus:border-gold font-medium"
            >
              <option value="all">{tx('All Couriers', 'सर्व कुरिअर्स')}</option>
              <option value="delhivery">Delhivery Surface / Air</option>
              <option value="bluedart">Blue Dart Air / Surface</option>
              <option value="dtdc">DTDC Express</option>
              <option value="india_post">India Post (स्पीड पोस्ट)</option>
              <option value="xpressbees">Xpressbees</option>
              <option value="other">{tx('Other / Shiprocket', 'इतर / शिपरॉकेट')}</option>
            </select>

            {/* Date filter */}
            <div className="relative">
              <CalendarDays className="w-4 h-4 text-charcoal-light absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="date"
                value={filterDate}
                onChange={(e) => {
                  setFilterDate(e.target.value);
                  setSelectedBundleId('');
                }}
                aria-label={tx('Filter by date', 'तारखेनुसार फिल्टर')}
                className="pl-9 pr-3 py-2 text-xs sm:text-sm border border-border-warm rounded-xl focus:outline-none focus:border-gold"
              />
            </div>
            {filterDate && (
              <button
                onClick={() => {
                  setFilterDate('');
                  setSelectedBundleId('');
                }}
                className="text-xs text-gold font-semibold hover:underline"
              >
                {tx('Clear date', 'तारीख काढा')}
              </button>
            )}

            {/* Print Bundle / Batch Filter */}
            <div className="relative">
              <Layers className="w-4 h-4 text-amber-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <select
                value={selectedBundleId}
                onChange={(e) => handleSelectBundle(e.target.value)}
                title={tx('Select a print batch/bundle to filter & auto-select orders', 'प्रिंट बॅच/बंडल फिल्टर करून ऑर्डर्स आपोआप निवडण्यासाठी निवडा')}
                className={`pl-9 pr-3 py-2 text-xs sm:text-sm border rounded-xl bg-white font-medium focus:outline-none focus:border-gold max-w-[280px] truncate ${
                  selectedBundleId
                    ? 'border-amber-400 bg-amber-50/50 text-amber-900 font-semibold shadow-2xs'
                    : 'border-border-warm text-charcoal'
                }`}
              >
                <option value="">{tx('📦 All Batches / Bundles', '📦 सर्व बॅचेस / बंडल')}</option>
                {filterDate && (
                  <option value={`all_date_${filterDate}`}>
                    ⚡ {tx(`Auto-select all on ${filterDate}`, `${filterDate} वरील सर्व ऑर्डर्स निवडा`)}
                  </option>
                )}
                {filteredBundles.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.displayName}
                  </option>
                ))}
              </select>
            </div>
            {selectedBundleId && (
              <button
                type="button"
                onClick={() => setSelectedBundleId('')}
                className="text-xs text-amber-700 font-semibold hover:underline"
              >
                {tx('Clear bundle', 'बंडल काढा')}
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            <button
              type="button"
              disabled={manifestBusy}
              onClick={handlePrintManifestForToday}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm rounded-xl border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 font-semibold transition-colors shadow-2xs cursor-pointer disabled:opacity-50"
              title={tx('Generate 2-in-1 A4 portrait pickup manifest for today\'s pickup', 'आजच्या पिकअपसाठी २-इन-१ मॅनिफेस्ट प्रिंट करा')}
            >
              {manifestBusy ? <Loader2 className="w-4 h-4 animate-spin text-sky-700" /> : <FileText className="w-4 h-4 text-sky-700" />}
              <span>{tx('Print Manifest (2-in-1)', 'मॅनिफेस्ट प्रिंट (२-इन-१)')}</span>
            </button>

            <button
              type="button"
              onClick={() => setCropModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-900 font-semibold transition-colors shadow-2xs cursor-pointer"
              title={tx('Upload Shiprocket combined PDF to auto-crop and tile 8 labels on A4', 'शिपरोकेट PDF लेबल्स A4 शीटवर ८ क्रॉप करा')}
            >
              <Scissors className="w-4 h-4 text-amber-700" />
              <span>{tx('Crop Labels (8-on-1)', 'लेबल्स क्रॉप करा (८-ऑन-१)')}</span>
            </button>

            <a
              href="/admin/print-center"
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm rounded-xl border border-purple-300 bg-purple-50 hover:bg-purple-100 text-purple-900 font-semibold transition-colors shadow-2xs cursor-pointer"
              title={tx('Open dedicated Print Center for 8-on-1 label tiling and whitespace-removed manifest combining', '८-ऑन-१ लेबल्स आणि झिरो-वेस्ट मॅनिफेस्टसाठी प्रिंट सेंटर उघडा')}
            >
              <Printer className="w-4 h-4 text-purple-700" />
              <span>{tx('Print Center', 'प्रिंट सेंटर')}</span>
            </a>

            <button
              onClick={exportCsv}
              disabled={visible.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm rounded-xl border border-border-warm text-charcoal hover:border-gold hover:text-gold font-medium disabled:opacity-40 transition-colors"
            >
              <Download className="w-4 h-4" />
              {tx('Export CSV', 'CSV डाऊनलोड')}
            </button>
          </div>
        </div>

        {/* Status delay warning banner if in pending tab */}
        {statusTab === 'pending' && counts.delayed > 0 && (
          <div className="bg-red-50 border-b border-red-200 px-4 py-2.5 text-xs text-red-900 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 flex-shrink-0" />
            <span>
              {tx(
                `Attention: ${counts.delayed} parcel(s) were printed over 24-48 hours ago and have not been picked up yet! Please check packing / hold status.`,
                `लक्ष द्या: ${counts.delayed} पार्सल २४-४८ तासांपूर्वी प्रिंट झाले आहेत पण अजून पिकअप झालेले नाहीत! कृपया पॅकिंग किंवा होल्ड तपासा.`
              )}
            </span>
          </div>
        )}

        {/* Multi-Order Search Results & Instant Selection Banner */}
        {multiSearchStats && (
          <div className="bg-amber-50/90 border-b border-amber-300 px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs shadow-xs animate-in fade-in duration-200">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-amber-200 text-amber-900 font-bold font-mono">
                <Layers className="w-4 h-4 text-amber-800" />
                {tx('Multi-Order Search', 'मल्टी-ऑर्डर शोध')}: {multiSearchStats.matchedOrderIds.length} / {multiSearchStats.totalRequested} {tx('found in Shipping Master', 'नोंदीत सापडल्या')}
              </span>
              {multiSearchStats.missingTokens.length > 0 && (
                <span className="text-red-700 font-semibold bg-red-100 px-2.5 py-1 rounded-xl border border-red-200">
                  {tx('Not found in records', 'नोंदीत सापडल्या नाहीत')} ({multiSearchStats.missingTokens.length}):{' '}
                  <strong className="font-mono">{multiSearchStats.missingTokens.join(', ')}</strong>
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => {
                  const allSelected =
                    multiSearchStats.matchedOrderIds.length > 0 &&
                    multiSearchStats.matchedOrderIds.every((id) => selectedIds.includes(id));
                  if (allSelected) {
                    setSelectedIds((prev) => prev.filter((id) => !multiSearchStats.matchedOrderIds.includes(id)));
                  } else {
                    setSelectedIds((prev) => Array.from(new Set([...prev, ...multiSearchStats.matchedOrderIds])));
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-charcoal text-white font-bold hover:bg-charcoal/90 transition-all shadow-xs cursor-pointer"
              >
                <Check className="w-3.5 h-3.5 text-gold" />
                <span>
                  {multiSearchStats.matchedOrderIds.length > 0 &&
                  multiSearchStats.matchedOrderIds.every((id) => selectedIds.includes(id))
                    ? tx('Deselect Matched', 'निवड रद्द करा')
                    : tx(
                        `Select All ${multiSearchStats.matchedOrderIds.length} Matched`,
                        `सर्व ${multiSearchStats.matchedOrderIds.length} ऑर्डर्स निवडा`
                      )}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setSearch('')}
                className="text-charcoal-light hover:text-charcoal font-semibold underline px-2 py-1 cursor-pointer"
              >
                {tx('Clear Search', 'शोध पुसा')}
              </button>
            </div>
          </div>
        )}

        {/* Bulk Action Bar (when orders selected) */}
        {selectedIds.length > 0 && (
          <div className="bg-charcoal text-white px-4 py-3 border-b border-charcoal flex flex-wrap items-center justify-between gap-3 animate-in fade-in duration-200">
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-gold text-charcoal font-bold text-xs">
                {selectedIds.length}
              </span>
              <span className="text-xs sm:text-sm font-semibold">
                {tx(
                  `${selectedIds.length} orders selected`,
                  `${selectedIds.length} ऑर्डर्स निवडल्या`
                )}
              </span>
              <button
                type="button"
                onClick={() => setSelectedIds([])}
                className="text-xs text-ivory/70 hover:text-white underline ml-2"
              >
                {tx('Deselect All', 'सर्व निवडी काढा')}
              </button>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                disabled={bulkBusy}
                onClick={handleOpenShiprocketDispatch}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-500 text-white text-xs font-bold transition-all shadow-xs disabled:opacity-50 cursor-pointer"
                title={tx('Select couriers and book shipments via Shiprocket', 'शिपरोकेटद्वारे कुरिअर निवडून पाठवा')}
              >
                <Rocket className="w-3.5 h-3.5 text-amber-300" />
                <span>{tx('Ship via Shiprocket', 'शिपरोकेटने पाठवा')}</span>
              </button>

              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => {
                  setBulkBoxPresetId('standard');
                  setBulkBoxModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-white text-xs font-bold transition-all shadow-xs disabled:opacity-50 cursor-pointer"
                title={tx('Batch assign box preset and weight to all selected orders', 'सर्व निवडलेल्या ऑर्डर्ससाठी बॉक्स आणि वजन एकत्र बदला')}
              >
                <Box className="w-3.5 h-3.5 text-white" />
                <span>{tx('Set Box & Weight', 'बॉक्स व वजन बदला')}</span>
              </button>

              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => openHandoverModal(selectedIds)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold transition-all shadow-xs disabled:opacity-50 cursor-pointer"
                title={tx('Mark selected parcels as Handed to Courier / Out for Delivery with exact timestamp', 'निवडलेली पार्सल्स कुरिअरकडे दिल्याचा अचूक दिनांक व वेळ नोंदवा')}
              >
                <Truck className="w-3.5 h-3.5 text-indigo-200" />
                <span>{tx('Mark Out for Delivery', 'कुरिअरकडे दिले')}</span>
              </button>

              <button
                type="button"
                disabled={manifestBusy}
                onClick={handlePrintManifestForSelected}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold transition-all shadow-xs disabled:opacity-50 cursor-pointer"
                title={tx('Generate 2-in-1 A4 portrait pickup manifest for delivery person signature', 'डिलिव्हरी बॉयच्या सहीसाठी २-इन-१ A4 मॅनिफेस्ट प्रिंट करा')}
              >
                {manifestBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                <span>{tx('Print Manifest (2-in-1)', 'मॅनिफेस्ट प्रिंट करा')}</span>
              </button>

              <button
                type="button"
                disabled={bulkBusy}
                onClick={() => {
                  setBulkTargetDate(pickupDate || getTodayDateStr());
                  setBulkDateModalOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gold text-charcoal text-xs font-bold hover:bg-gold-light transition-colors disabled:opacity-50"
              >
                <Calendar className="w-3.5 h-3.5" />
                <span>{tx('Bulk Update Pickup Date', 'पिकअप तारीख एकत्र बदला')}</span>
              </button>

              <button
                type="button"
                disabled={bulkBusy}
                onClick={handleBulkPrintAgain}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-gold hover:bg-gold-light text-charcoal text-xs font-bold transition-all shadow-xs disabled:opacity-50 cursor-pointer"
                title={tx('Reprint A4 shipping address labels with QR for selected orders', 'निवडलेल्या ऑर्डर्सचे पत्ते आणि QR कोड पुन्हा प्रिंट करा')}
              >
                <Printer className="w-3.5 h-3.5" />
                <span>{tx('Bulk Print again', 'पुन्हा एकत्र प्रिंट करा')}</span>
              </button>

              <button
                type="button"
                disabled={bulkBusy}
                onClick={handleBulkDelete}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition-colors disabled:opacity-50"
                title={tx('Permanently delete selected orders from shipping master', 'निवडलेल्या ऑर्डर्स कायमच्या हटवा')}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{tx('Delete Selected Entries', 'नोंदी कायमच्या हटवा')}</span>
              </button>
            </div>
          </div>
        )}

        {/* Table Content */}
        {loading ? (
          <div className="p-12 text-center text-charcoal-light">
            <Loader2 className="w-7 h-7 animate-spin mx-auto mb-2 text-gold" />
            {tx('Loading shipping records…', 'शिपिंग नोंदी लोड होत आहेत…')}
          </div>
        ) : loadError && !tableMissing ? (
          <div className="p-6 text-sm text-red-700">{loadError}</div>
        ) : visible.length === 0 ? (
          <div className="p-12 text-center text-sm text-charcoal-light">
            {entries.length === 0
              ? tx('No orders recorded yet. Generate labels from Address Print + QR or scan a label.', 'अजून कोणत्याही ऑर्डर्स नाहीत.')
              : tx('No records match your active filters.', 'या फिल्टरसाठी नोंदी नाहीत.')}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm">
              <thead>
                <tr className="bg-ivory-dark/60 text-left text-[11px] uppercase tracking-wider text-charcoal-light border-b border-border-warm">
                  <th className="w-10 px-3 py-3 text-center">
                    <input
                      type="checkbox"
                      aria-label={tx('Select all visible orders', 'सर्व ऑर्डर्स निवडा')}
                      checked={visible.length > 0 && visible.every((e) => selectedIds.includes(e.id))}
                      onChange={() => handleToggleSelectAll(visible)}
                      className="rounded border-border-warm text-gold focus:ring-gold cursor-pointer"
                    />
                  </th>
                  <th className="px-4 sm:px-5 py-3.5 font-semibold">{tx('Order No', 'ऑर्डर नं.')}</th>
                  <th className="px-4 sm:px-5 py-3.5 font-semibold">{tx('Customer & Address', 'ग्राहक आणि पत्ता')}</th>
                  <th className="px-4 sm:px-5 py-3.5 font-semibold">{tx('Status & Timing', 'स्थिती आणि वेळ')}</th>
                  <th className="px-4 sm:px-5 py-3.5 font-semibold">{tx('Courier & Docket', 'कुरिअर आणि डॉकेट')}</th>
                  <th className="px-4 sm:px-5 py-3.5 font-semibold min-w-[160px]">{tx('Package & Weight', 'पॅकेज व वजन')}</th>
                  <th className="px-4 sm:px-5 py-3.5 font-semibold">{tx('WhatsApp Tracking', 'व्हॉट्सॲप ट्रॅकिंग')}</th>
                  <th className="px-3 sm:px-4 py-3.5 text-right">{tx('Actions', 'कृती')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border-warm/80">
                {visible.map((e) => {
                  const effectiveStatus = String(e.status || (e.shipped_at ? 'out_for_delivery' : 'pending')).toLowerCase();
                  const courierMeta = resolveCourierMeta(e.courier_partner, e.notes);
                  const statusMeta = getShippingStatusMeta(effectiveStatus);
                  const elapsedPrinted = getTimeElapsed(e.printed_at || e.created_at);
                  const isDelayed = effectiveStatus === 'pending' && elapsedPrinted.hours >= 24;

                  return (
                    <tr
                      key={e.id}
                      className={`transition-colors duration-700 ${
                        selectedIds.includes(e.id)
                          ? 'bg-gold/10'
                          : highlightId === e.id
                          ? 'bg-gold/20'
                          : isDelayed
                          ? 'bg-red-50/40 hover:bg-red-50/70'
                          : 'hover:bg-ivory/50'
                      }`}
                    >
                      {/* Checkbox */}
                      <td className="w-10 px-3 py-3 align-top text-center">
                        <input
                          type="checkbox"
                          aria-label={`Select order ${e.order_number}`}
                          checked={selectedIds.includes(e.id)}
                          onChange={() => handleToggleSelectOne(e.id)}
                          className="rounded border-border-warm text-gold focus:ring-gold cursor-pointer mt-1"
                        />
                      </td>

                      {/* Order Number & Printed Info */}
                      <td className="px-4 py-3 align-top">
                        <div className="font-mono font-bold text-charcoal text-sm sm:text-base flex items-center gap-1.5 flex-wrap">
                          <span>#{e.order_number}</span>
                          {(() => {
                            const amt = getOrderAmount(e);
                            if (!amt) return null;
                            return (
                              <span
                                className="font-mono font-bold text-[10px] text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.2 rounded"
                                title={tx('Order Bill Amount (₹)', 'ऑर्डर बिल रक्कम (₹)')}
                              >
                                ₹{amt}
                              </span>
                            );
                          })()}
                        </div>
                        <div className="text-[11px] text-charcoal-light mt-0.5">
                          {tx('Printed', 'प्रिंट')}: {elapsedPrinted.text}
                        </div>
                        {e.handed_to && (
                          <div className="text-[10px] text-charcoal-light/80 mt-0.5">
                            {tx('Carrier', 'वाहक')}: <span className="font-medium text-charcoal">{e.handed_to}</span>
                          </div>
                        )}
                        {/* Bundle Badge */}
                        {(() => {
                          const b = entryBundleMap.get(e.id);
                          if (!b || b.count <= 1) return null;
                          const isSelected = selectedBundleId === b.id;
                          return (
                            <div className="mt-1.5">
                              <button
                                type="button"
                                onClick={() => handleSelectBundle(b.id)}
                                className={`inline-flex items-center gap-1 text-[10px] px-2 py-0.5 rounded-md font-semibold transition-all border shadow-2xs cursor-pointer ${
                                  isSelected
                                    ? 'bg-amber-600 text-white border-amber-700'
                                    : 'bg-amber-50 hover:bg-amber-100 text-amber-900 border-amber-300'
                                }`}
                                title={tx(
                                  `Click to filter & auto-select this batch of ${b.count} orders (${b.timeLabel})`,
                                  `या बॅचमधील सर्व ${b.count} ऑर्डर्स निवडण्यासाठी क्लिक करा (${b.timeLabel})`
                                )}
                              >
                                <Layers className="w-2.5 h-2.5" />
                                <span>{tx(`Batch (${b.count} pcs)`, `बॅच (${b.count} ऑर्डर्स)`)}</span>
                              </button>
                            </div>
                          );
                        })()}
                      </td>

                      {/* Customer Details & Address */}
                      <td className="px-4 py-3 align-top max-w-[240px]">
                        <div className="font-semibold text-charcoal truncate">
                          {e.customer_name || '—'}
                        </div>
                        {e.customer_mobile && (
                          <div className="text-xs font-mono text-charcoal-light mt-0.5">
                            {e.customer_mobile}
                          </div>
                        )}
                        {e.customer_address ? (
                          <div className="mt-1.5 p-2 rounded-xl bg-ivory/80 border border-border-warm/70 text-[11px] space-y-1">
                            <div className="text-charcoal leading-snug line-clamp-3">
                              {e.customer_address}
                            </div>
                            {(e.customer_city || e.customer_pincode) && (
                              <div className="text-[10px] text-charcoal-light font-medium">
                                {[e.customer_city, e.customer_pincode].filter(Boolean).join(' - ')}
                              </div>
                            )}
                            <div className="pt-0.5 flex items-center justify-end">
                              <button
                                type="button"
                                onClick={() => handleClearAddressSingle(e)}
                                className="inline-flex items-center gap-1 text-[10px] text-red-600 hover:text-red-700 hover:underline font-semibold"
                                title={tx('Delete / Clear this address', 'हा पत्ता काढून टाका')}
                              >
                                <Eraser className="w-3 h-3" />
                                <span>{tx('Delete Address', 'पत्ता हटवा')}</span>
                              </button>
                            </div>
                          </div>
                        ) : (
                          (e.customer_city || e.customer_pincode) ? (
                            <div className="text-[11px] text-charcoal-light truncate mt-0.5">
                              {[e.customer_city, e.customer_pincode].filter(Boolean).join(' - ')}
                            </div>
                          ) : (
                            <div className="text-[11px] text-charcoal-light/60 italic mt-0.5">
                              {tx('No address on record', 'पत्ता उपलब्ध नाही')}
                            </div>
                          )
                        )}
                      </td>

                      {/* Status & Timing */}
                      <td className="px-4 py-3 align-top min-w-[170px]">
                        <div className="space-y-1">
                          <span
                            className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${
                              isDelayed
                                ? 'bg-red-100 text-red-800 border-red-300'
                                : `${statusMeta.bg} ${statusMeta.text} ${statusMeta.border}`
                            }`}
                          >
                            {effectiveStatus === 'delivered' ? (
                              <CheckCircle2 className="w-3 h-3" />
                            ) : effectiveStatus === 'out_for_delivery' ? (
                              <Truck className="w-3 h-3" />
                            ) : effectiveStatus === 'pending' ? (
                              <Clock className="w-3 h-3" />
                            ) : (
                              <Truck className="w-3 h-3" />
                            )}
                            {isDelayed
                              ? tx(`Delayed (${elapsedPrinted.text})`, `उशीर (${elapsedPrinted.text})`)
                              : (isMr ? statusMeta.labelMr : statusMeta.labelEn)}
                          </span>

                          {/* Shipped / Handover timestamp */}
                          {e.shipped_at && (
                            <div className="text-[11px] text-charcoal font-medium">
                              <span className="text-charcoal-light font-normal">{tx('Shipped:', 'डिस्पॅच:')}</span>{' '}
                              {formatShippedAt(e.shipped_at)}
                            </div>
                          )}

                          {/* Handed to Carrier person */}
                          {e.handed_to && (
                            <div className="text-[10px] text-charcoal-light">
                              {tx('To:', 'कडे:')}{' '}
                              <span className="font-semibold text-charcoal">{e.handed_to}</span>
                            </div>
                          )}

                          {/* Latest tracking location scan if available */}
                          {e.notes && e.notes.includes('|') && (
                            <div
                              className="text-[10px] text-blue-700 font-medium truncate max-w-[190px]"
                              title={e.notes.split('|')[1]?.trim()}
                            >
                              📍 {e.notes.split('|')[1]?.trim()}
                            </div>
                          )}

                          {/* Quick 1-click Hand to Courier action for pending orders */}
                          {effectiveStatus === 'pending' && (
                            <div className="pt-1">
                              <button
                                type="button"
                                onClick={() => openHandoverModal([e.id])}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-bold bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border border-indigo-200 transition-colors cursor-pointer shadow-2xs"
                                title={tx('Record exact handover time to courier person', 'कुरिअरकडे दिल्याची वेळ नोंदवा')}
                              >
                                <Truck className="w-3 h-3 text-indigo-600" />
                                <span>{tx('Hand to Courier', 'कुरिअरकडे द्या')}</span>
                              </button>
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Courier & Docket info */}
                      <td className="px-4 py-3 align-top min-w-[210px]">
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold border ${courierMeta.badgeBg} ${courierMeta.badgeBorder} ${courierMeta.badgeText}`}
                            >
                              {(() => {
                                if (e.notes && e.notes.includes('Shiprocket:')) {
                                  const extracted = e.notes.replace(/.*Shiprocket:\s*/i, '').split('|')[0].trim();
                                  if (extracted) return extracted;
                                }
                                return isMr ? courierMeta.nameMr : courierMeta.name;
                              })()}
                            </span>
                          </div>

                          {e.tracking_number ? (
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-xs font-bold text-charcoal bg-ivory-dark/60 px-2 py-0.5 rounded border border-border-warm">
                                {e.tracking_number}
                              </span>
                              {e.tracking_url && (
                                <a
                                  href={e.tracking_url}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="text-xs text-gold hover:underline inline-flex items-center gap-0.5 font-medium"
                                >
                                  <span>{tx('Track', 'ट्रॅक')}</span>
                                  <ExternalLink className="w-3 h-3" />
                                </a>
                              )}
                            </div>
                          ) : (
                            <div className="flex items-center gap-2 flex-wrap pt-0.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedIds([e.id]);
                                  handleOpenShiprocketDispatch();
                                }}
                                className="inline-flex items-center gap-1 text-[11px] font-bold text-purple-700 hover:text-purple-800 bg-purple-50 hover:bg-purple-100 px-2 py-0.5 rounded-lg border border-purple-200 transition-colors cursor-pointer"
                              >
                                <Rocket className="w-3 h-3 text-purple-600" />
                                <span>{tx('Ship via Shiprocket', 'शिपरोकेटने बुक करा')}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditModal(e)}
                                className="text-[10px] text-charcoal-light hover:text-gold underline cursor-pointer"
                                title={tx('Offline manual tracking number', 'मॅन्युअल ट्रॅकिंग')}
                              >
                                {tx('+ Manual', '+ मॅन्युअल')}
                              </button>
                            </div>
                          )}

                          {/* Docket photo thumbnail if available */}
                          {e.docket_photo_url && (
                            <div className="pt-0.5">
                              <button
                                type="button"
                                onClick={() => setViewingPhotoUrl(e.docket_photo_url)}
                                className="inline-flex items-center gap-1 text-[11px] text-charcoal-light hover:text-gold transition-colors"
                              >
                                <ImageIcon className="w-3 h-3 text-gold" />
                                <span>{tx('View Docket Photo', 'डॉकेट फोटो पहा')}</span>
                              </button>
                            </div>
                          )}

                          {/* Quick edit link if already assigned */}
                          {e.tracking_number && (
                            <div className="pt-0.5">
                              <button
                                type="button"
                                onClick={() => openEditModal(e)}
                                className="text-[10px] text-charcoal-light hover:text-gold underline cursor-pointer"
                              >
                                {tx('Edit details', 'बदला')}
                              </button>
                            </div>
                          )}
                        </div>
                      </td>

                      {/* Package Box & Weight */}
                      <td className="px-4 sm:px-5 py-3.5 align-top whitespace-nowrap">
                        {(() => {
                          const pkg = getOrderPackageSpecs(e);
                          const preset = BOX_PRESETS.find(
                            (p) => p.id === pkg.preset_id || (pkg.preset_id === 'medium' && p.id === 'standard')
                          );
                          return (
                            <div className="space-y-1">
                              <button
                                type="button"
                                onClick={() => {
                                  setBoxModalEntry(e);
                                  setBoxModalSpecs(pkg);
                                }}
                                className="group inline-flex flex-col text-left px-3 py-1.5 rounded-xl border border-border-warm bg-white hover:border-gold hover:bg-gold/5 hover:shadow-xs transition-all cursor-pointer"
                                title={tx('Click to edit parcel dimensions & weight', 'बॉक्स साईज किंवा वजन बदलण्यासाठी क्लिक करा')}
                              >
                                <div className="flex items-center gap-1.5">
                                  <Box className="w-3.5 h-3.5 text-gold-dark group-hover:scale-110 transition-transform flex-shrink-0" />
                                  <span className="font-bold text-xs text-charcoal">
                                    {preset ? tx(preset.name, preset.nameMr) : tx('Custom Box', 'कस्टम बॉक्स')}
                                  </span>
                                  <Edit3 className="w-2.5 h-2.5 text-charcoal-light/40 group-hover:text-gold transition-colors ml-0.5" />
                                </div>
                                <div className="flex items-center gap-2 mt-1 text-[11px] font-mono text-charcoal-light">
                                  <span className="font-semibold text-charcoal/80">{pkg.length}×{pkg.breadth}×{pkg.height} cm</span>
                                  <span className="font-bold text-amber-900 bg-amber-100/80 px-1.5 py-0.2 rounded border border-amber-200/80">
                                    {pkg.weight_kg >= 1 ? `${pkg.weight_kg} kg` : `${Math.round(pkg.weight_kg * 1000)}g`}
                                  </span>
                                </div>
                              </button>
                            </div>
                          );
                        })()}
                      </td>

                      {/* 1-Click WhatsApp Button */}
                      <td className="px-4 py-3 align-top min-w-[175px]">
                        {!e.customer_mobile ? (
                          <span className="text-[11px] text-charcoal-light/70 italic">
                            {tx('No mobile on label', 'मोबाईल नंबर नाही')}
                          </span>
                        ) : !e.courier_partner ? (
                          <button
                            type="button"
                            onClick={() => openEditModal(e)}
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-ivory-dark/60 text-charcoal-light border border-dashed border-border-warm hover:border-gold hover:text-gold hover:bg-gold/5 transition-colors"
                            title={tx('Assign courier partner first to enable Send Tracking', 'ट्रॅकिंग पाठवण्यासाठी आधी कुरिअर निवडा')}
                          >
                            <Truck className="w-3.5 h-3.5 text-charcoal-light/60" />
                            <span>{tx('Assign Courier First', 'आधी कुरिअर जोडा')}</span>
                          </button>
                        ) : (
                          <div className="space-y-1.5">
                            <button
                              type="button"
                              onClick={() => handleSendWhatsApp(e)}
                              className={`w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition-all shadow-xs ${
                                e.whatsapp_sent
                                  ? 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300'
                                  : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                              }`}
                            >
                              <MessageCircle className="w-3.5 h-3.5" />
                              <span>
                                {e.whatsapp_sent
                                  ? tx('✓ Sent (Resend)', '✓ पाठवले (पुन्हा)')
                                  : tx('Send Tracking', 'ट्रॅकिंग पाठवा')}
                              </span>
                            </button>
                            {e.whatsapp_sent && (
                              <div className="text-[10px] text-emerald-700 text-center font-medium">
                                {tx('Tracking link sent to WhatsApp', 'व्हॉट्सॲपवर पाठवले')}
                              </div>
                            )}
                          </div>
                        )}
                      </td>

                      {/* Actions: Print, Edit & Delete */}
                      <td className="px-3 py-3 align-top text-right whitespace-nowrap">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            onClick={() => handlePrintSingle(e)}
                            className="p-1.5 text-charcoal-light hover:text-gold hover:bg-gold/10 rounded-lg transition-colors cursor-pointer"
                            title={tx('Print label again with QR', 'लेबल पुन्हा प्रिंट करा')}
                          >
                            <Printer className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(e)}
                            className="p-1.5 text-charcoal-light hover:text-gold hover:bg-gold/10 rounded-lg transition-colors"
                            title={tx('Edit order details', 'ऑर्डर माहिती बदला')}
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDelete(e)}
                            className="p-1.5 text-charcoal-light hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                            title={tx('Permanently delete entry', 'नोंद कायमची हटवा')}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Edit Courier & Docket Modal */}
      {editingEntry && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-lg w-full border border-border-warm shadow-2xl my-auto flex flex-col max-h-[min(90vh,720px)] overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Sticky Header */}
            <div className="flex items-center justify-between border-b border-border-warm p-4 sm:p-5 shrink-0 bg-white">
              <div>
                <h3 className="font-serif text-lg font-bold text-charcoal">
                  {tx('Assign Courier & Docket', 'कुरिअर आणि डॉकेट जोडा')}
                </h3>
                <p className="text-xs text-charcoal-light">
                  {tx('Order', 'ऑर्डर')} #{editingEntry.order_number} · {editingEntry.customer_name || 'Customer'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingEntry(null)}
                className="p-1.5 rounded-xl text-charcoal-light hover:text-charcoal hover:bg-ivory cursor-pointer transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Form Body */}
            <div className="p-4 sm:p-6 space-y-4 text-xs sm:text-sm overflow-y-auto overscroll-contain flex-1 min-h-0">
              {/* Customer & Address Details */}
              <div className="p-3.5 rounded-2xl bg-ivory/60 border border-border-warm space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="font-bold text-xs text-charcoal uppercase tracking-wider">
                    {tx('Customer Information & Address', 'ग्राहक माहिती आणि पत्ता')}
                  </div>
                  {editCustomerAddress && (
                    <button
                      type="button"
                      onClick={() => setEditCustomerAddress('')}
                      className="inline-flex items-center gap-1 text-[11px] text-red-600 hover:text-red-700 underline font-semibold"
                      title={tx('Remove delivery address', 'पत्ता काढून टाका')}
                    >
                      <Eraser className="w-3 h-3" />
                      <span>{tx('Clear Address (पत्ता हटवा)', 'पत्ता हटवा')}</span>
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-charcoal-light mb-1">
                      {tx('Customer Name', 'ग्राहकाचे नाव')}
                    </label>
                    <input
                      type="text"
                      value={editCustomerName}
                      onChange={(e) => setEditCustomerName(e.target.value)}
                      placeholder="e.g. Shailaja Bhosale"
                      className="w-full border border-border-warm rounded-xl px-3 py-1.5 text-xs bg-white focus:outline-none focus:border-gold text-charcoal"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-charcoal-light mb-1">
                      {tx('Mobile Number', 'मोबाईल नंबर')}
                    </label>
                    <input
                      type="tel"
                      value={editCustomerMobile}
                      onChange={(e) => setEditCustomerMobile(e.target.value)}
                      placeholder="e.g. 9876543210"
                      className="w-full border border-border-warm rounded-xl px-3 py-1.5 text-xs bg-white font-mono focus:outline-none focus:border-gold text-charcoal"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-charcoal-light mb-1">
                    {tx('Delivery Address', 'डिलिव्हरी पत्ता')}
                  </label>
                  <textarea
                    rows={2}
                    value={editCustomerAddress}
                    onChange={(e) => setEditCustomerAddress(e.target.value)}
                    placeholder={tx('Street, building, flat or house details', 'घर, इमारत, गल्ली किंवा रस्ता')}
                    className="w-full border border-border-warm rounded-xl px-3 py-1.5 text-xs bg-white focus:outline-none focus:border-gold text-charcoal resize-none"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[11px] font-semibold text-charcoal-light mb-1">
                      {tx('Landmark (लँडमार्क / जवळचे ठिकाण)', 'लँडमार्क / जवळचे ठिकाण')}
                    </label>
                    <input
                      type="text"
                      value={editCustomerLandmark}
                      onChange={(e) => setEditCustomerLandmark(e.target.value)}
                      placeholder={tx('e.g. Near Ganpati Mandir / Opp Bharat Gas', 'उदा. गणपती मंदिरा जवळ / Opp Bharat Gas')}
                      className="w-full border border-border-warm rounded-xl px-3 py-1.5 text-xs bg-white focus:outline-none focus:border-gold text-charcoal"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-semibold text-charcoal-light mb-1 flex items-center gap-1">
                      {tx('Pincode', 'पिनकोड')}
                      {!editCustomerPincode.trim() && (
                        <span className="bg-red-100 text-red-600 text-[9px] font-bold px-1.5 py-0.5 rounded-full border border-red-200">
                          {tx('Missing — required for Shiprocket', 'आवश्यक — Shiprocket साठी')}
                        </span>
                      )}
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      maxLength={6}
                      value={editCustomerPincode}
                      onChange={(e) => setEditCustomerPincode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                      placeholder="e.g. 421306"
                      className={`w-full border rounded-xl px-3 py-1.5 text-xs bg-white font-mono focus:outline-none focus:border-gold text-charcoal ${
                        !editCustomerPincode.trim()
                          ? 'border-red-300 bg-red-50/40 focus:border-red-400'
                          : 'border-border-warm'
                      }`}
                    />
                  </div>
                </div>
              </div>

              {/* Pickup Status & Date Control */}
              <div className="p-3.5 rounded-2xl bg-ivory/60 border border-border-warm space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 font-bold text-xs text-charcoal uppercase tracking-wider">
                    <Calendar className="w-3.5 h-3.5 text-gold" />
                    <span>{tx('Pickup Status & Date', 'पिकअप स्थिती व तारीख')}</span>
                  </div>
                  <span className="text-[10px] text-charcoal-light">
                    {tx('Back-date or edit pickup timestamp', 'पिकअप तारीख बदला किंवा मागील तारीख द्या')}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-semibold text-charcoal-light mb-1">
                      {tx('Pipeline Status', 'ऑर्डर स्थिती')}
                    </label>
                    <select
                      value={editStatus}
                      onChange={(e) => setEditStatus(e.target.value as ShippingStatus)}
                      className="w-full border border-border-warm rounded-xl px-3 py-2 text-xs bg-white focus:outline-none focus:border-gold font-medium text-charcoal"
                    >
                      <option value="pending">{tx('🟡 Pending Pickup', '🟡 पिकअप बाकी')}</option>
                      <option value="picked_up">{tx('🔵 Picked Up (Hub Handover)', '🔵 पिकअप झाले')}</option>
                      <option value="dispatched">{tx('🟢 Dispatched', '🟢 डिस्पॅच पूर्ण')}</option>
                    </select>
                  </div>

                  <div>
                    <label className="block text-[11px] font-semibold text-charcoal-light mb-1">
                      {tx('Pickup Date & Time (Back-date)', 'पिकअप तारीख व वेळ')}
                    </label>
                    <input
                      type="datetime-local"
                      value={editShippedAt}
                      onChange={(e) => {
                        setEditShippedAt(e.target.value);
                        if (e.target.value && editStatus === 'pending') {
                          setEditStatus('picked_up');
                        }
                      }}
                      className="w-full border border-border-warm rounded-xl px-3 py-1.5 text-xs bg-white font-mono focus:outline-none focus:border-gold text-charcoal"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-charcoal-light mb-1">
                    {tx('Handed To / Delivery Person', 'डिलिव्हरी व्यक्तीचे नाव')}
                  </label>
                  <input
                    type="text"
                    value={editHandedTo}
                    onChange={(e) => setEditHandedTo(e.target.value)}
                    placeholder={tx('e.g. Maruti Boy / Mahesh', 'उदा. महेश / मारुती बॉय')}
                    className="w-full border border-border-warm rounded-xl px-3 py-1.5 text-xs bg-white focus:outline-none focus:border-gold text-charcoal"
                  />
                </div>

                <div className="flex items-center gap-2 pt-1 text-[11px] flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      const now = new Date();
                      const pad = (n: number) => String(n).padStart(2, '0');
                      setEditShippedAt(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:${pad(now.getMinutes())}`);
                      if (editStatus === 'pending') setEditStatus('picked_up');
                    }}
                    className="text-xs text-gold hover:underline font-semibold"
                  >
                    {tx('Set to Now', 'चालू वेळ सेट करा')}
                  </button>
                  <span className="text-charcoal-light/40">•</span>
                  <button
                    type="button"
                    onClick={() => {
                      const d = new Date();
                      d.setDate(d.getDate() - 1);
                      const pad = (n: number) => String(n).padStart(2, '0');
                      setEditShippedAt(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`);
                      if (editStatus === 'pending') setEditStatus('picked_up');
                    }}
                    className="text-xs text-amber-700 hover:underline font-semibold"
                  >
                    {tx('Set to Yesterday (मागील तारीख)', 'कालची तारीख')}
                  </button>
                  <span className="text-charcoal-light/40">•</span>
                  <button
                    type="button"
                    onClick={() => {
                      setEditShippedAt('');
                      setEditStatus('pending');
                    }}
                    className="text-xs text-charcoal-light hover:underline"
                  >
                    {tx('Clear Pickup Date', 'तारीख रद्द करा')}
                  </button>
                </div>
              </div>

              {/* Courier Partner Selection */}
              <div>
                <label className="block font-semibold text-charcoal mb-1.5">
                  {tx('Courier Service Partner', 'कुरिअर कंपनी')}
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {(['shree_maruti', 'anjani', 'india_post', 'other'] as CourierPartner[]).map((p) => {
                    const meta = COURIER_META[p];
                    const isSelected = editCourier === p;
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => setEditCourier(p)}
                        className={`p-2.5 rounded-xl border text-left font-medium transition-all ${
                          isSelected
                            ? 'border-gold bg-gold/10 text-charcoal shadow-xs'
                            : 'border-border-warm bg-white hover:bg-ivory/60 text-charcoal-light'
                        }`}
                      >
                        <div className="font-semibold text-charcoal">{meta.name}</div>
                        <div className="text-[10px] text-charcoal-light mt-0.5">
                          {isMr ? meta.nameMr : meta.website.replace('https://', '').replace('http://', '')}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Docket / Barcode Number */}
              <div>
                <label htmlFor="edit-docket" className="block font-semibold text-charcoal mb-1.5">
                  {tx('Docket / Barcode / Consignment No.', 'डॉकेट / बारकोड नंबर')}
                </label>
                <input
                  id="edit-docket"
                  value={editDocket}
                  onChange={(e) => setEditDocket(e.target.value)}
                  placeholder={
                    editCourier === 'india_post'
                      ? 'e.g. EM123456789IN'
                      : editCourier === 'anjani'
                      ? 'e.g. ANJ894204'
                      : 'e.g. 5204892'
                  }
                  className="w-full border border-border-warm rounded-xl px-3.5 py-2.5 bg-ivory/40 focus:outline-none focus:border-gold focus:ring-2 focus:ring-gold/20 font-mono"
                />
              </div>

              {/* Auto Generated Tracking Link Preview */}
              {editDocket.trim() && (
                <div className="p-3 rounded-xl bg-ivory border border-border-warm space-y-1">
                  <div className="text-[11px] font-semibold text-charcoal-light uppercase tracking-wider">
                    {tx('Generated Tracking Link Preview', 'तयार झालेली ट्रॅकिंग लिंक')}
                  </div>
                  <div className="text-xs font-mono text-gold break-all">
                    {COURIER_META[editCourier].getTrackingUrl(editDocket)}
                  </div>
                </div>
              )}

              {/* Package Dimensions & Weight */}
              <div className="p-3.5 rounded-2xl bg-ivory/60 border border-border-warm space-y-3">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 font-bold text-xs text-charcoal uppercase tracking-wider">
                    <Box className="w-3.5 h-3.5 text-gold" />
                    <span>{tx('Package Box & Weight', 'पॅकेज बॉक्स आणि वजन')}</span>
                  </div>
                  <span className="text-[10px] text-charcoal-light">
                    {tx('Used for Shiprocket rate & booking', 'शिपरोकेट बुकिंग व दरांसाठी')}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {BOX_PRESETS.map((p) => {
                    const isSel = editPackageSpecs.preset_id === p.id;
                    return (
                      <button
                        key={p.id}
                        type="button"
                        onClick={() =>
                          setEditPackageSpecs({
                            preset_id: p.id,
                            length: p.length,
                            breadth: p.breadth,
                            height: p.height,
                            weight_kg: p.weight_kg,
                          })
                        }
                        className={`p-2 rounded-xl text-left border transition-all cursor-pointer ${
                          isSel
                            ? 'bg-gold/15 border-gold text-charcoal shadow-xs'
                            : 'bg-white border-border-warm text-charcoal-light hover:border-gold/50'
                        }`}
                      >
                        <div className="font-bold text-xs text-charcoal">{tx(p.name, p.nameMr)}</div>
                        <div className="text-[10px] font-mono text-charcoal-light mt-0.5">
                          {p.length}×{p.breadth}×{p.height} cm · {p.weight_kg >= 1 ? `${p.weight_kg}kg` : `${Math.round(p.weight_kg * 1000)}g`}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="grid grid-cols-4 gap-2 pt-1 border-t border-border-warm/60">
                  <div>
                    <label className="text-[10px] font-bold text-charcoal-light block mb-0.5">L (cm)</label>
                    <input
                      type="number"
                      min="1"
                      value={editPackageSpecs.length}
                      onChange={(e) =>
                        setEditPackageSpecs((prev) => ({
                          ...prev,
                          preset_id: 'custom',
                          length: Number(e.target.value) || 1,
                        }))
                      }
                      className="w-full px-2 py-1 text-xs font-mono font-bold border border-border-warm rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-charcoal-light block mb-0.5">B (cm)</label>
                    <input
                      type="number"
                      min="1"
                      value={editPackageSpecs.breadth}
                      onChange={(e) =>
                        setEditPackageSpecs((prev) => ({
                          ...prev,
                          preset_id: 'custom',
                          breadth: Number(e.target.value) || 1,
                        }))
                      }
                      className="w-full px-2 py-1 text-xs font-mono font-bold border border-border-warm rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-charcoal-light block mb-0.5">H (cm)</label>
                    <input
                      type="number"
                      min="1"
                      value={editPackageSpecs.height}
                      onChange={(e) =>
                        setEditPackageSpecs((prev) => ({
                          ...prev,
                          preset_id: 'custom',
                          height: Number(e.target.value) || 1,
                        }))
                      }
                      className="w-full px-2 py-1 text-xs font-mono font-bold border border-border-warm rounded-lg bg-white"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-charcoal-light block mb-0.5">Wt (kg)</label>
                    <input
                      type="number"
                      step="0.05"
                      min="0.05"
                      value={editPackageSpecs.weight_kg}
                      onChange={(e) =>
                        setEditPackageSpecs((prev) => ({
                          ...prev,
                          preset_id: 'custom',
                          weight_kg: Number(e.target.value) || 0.2,
                        }))
                      }
                      className="w-full px-2 py-1 text-xs font-mono font-bold border border-border-warm rounded-lg bg-white"
                    />
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {/* Order Bill Amount (₹) */}
                <div>
                  <label htmlFor="edit-order-amount" className="block font-semibold text-charcoal mb-1.5 text-xs">
                    {tx('Order Bill Amount (₹) [Shiprocket]', 'ऑर्डर बिल रक्कम (₹)')}
                  </label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-emerald-700 text-sm">
                      ₹
                    </span>
                    <input
                      id="edit-order-amount"
                      type="number"
                      value={editOrderAmount}
                      onChange={(e) => setEditOrderAmount(e.target.value)}
                      placeholder="e.g. 530"
                      className="w-full pl-8 pr-3.5 py-2.5 text-sm font-mono font-bold border border-border-warm rounded-xl bg-ivory/40 focus:outline-none focus:border-gold focus:ring-2 focus:ring-gold/20 text-emerald-800"
                    />
                  </div>
                </div>

                {/* Shipping Cost (₹) Charged */}
                <div>
                  <label htmlFor="edit-cost" className="block font-semibold text-charcoal mb-1.5 text-xs">
                    {tx('Courier Shipping Cost (₹)', 'कुरिअर खर्च (₹)')}
                  </label>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-bold text-charcoal text-sm">
                      ₹
                    </span>
                    <input
                      id="edit-cost"
                      type="number"
                      value={editShippingCost}
                      onChange={(e) => setEditShippingCost(e.target.value)}
                      placeholder="e.g. 80"
                      className="w-full pl-8 pr-3.5 py-2.5 text-sm font-mono font-bold border border-border-warm rounded-xl bg-ivory/40 focus:outline-none focus:border-gold focus:ring-2 focus:ring-gold/20 text-charcoal"
                    />
                  </div>
                </div>
              </div>

              {/* Docket Photo Upload or URL */}
              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="font-semibold text-charcoal">
                    {tx('Parcel / Docket Photo (from WhatsApp)', 'पार्सल / डॉकेट फोटो')}
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) handleFileUpload(f);
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploadingPhoto}
                    className="text-xs font-semibold text-gold hover:underline inline-flex items-center gap-1"
                  >
                    {uploadingPhoto ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Upload className="w-3.5 h-3.5" />}
                    <span>{tx('Upload Photo', 'फोटो अपलोड करा')}</span>
                  </button>
                </div>
                <input
                  value={editPhotoUrl}
                  onChange={(e) => setEditPhotoUrl(e.target.value)}
                  placeholder={tx('Paste image URL or upload above', 'इमेज URL पेस्ट करा किंवा वरून अपलोड करा')}
                  className="w-full border border-border-warm rounded-xl px-3.5 py-2 text-xs bg-ivory/40 focus:outline-none focus:border-gold"
                />
                {editPhotoUrl && (
                  <div className="mt-2 relative w-20 h-20 rounded-lg overflow-hidden border border-border-warm bg-black/5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={editPhotoUrl}
                      alt="Docket preview"
                      className="w-full h-full object-cover"
                    />
                    <button
                      type="button"
                      onClick={() => setEditPhotoUrl('')}
                      className="absolute top-1 right-1 p-0.5 rounded-full bg-black/60 text-white"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Sticky Footer */}
            <div className="flex items-center justify-between gap-2 p-4 sm:p-5 border-t border-border-warm shrink-0 bg-ivory/30">
              <button
                type="button"
                onClick={() => {
                  if (editingEntry) handleDelete(editingEntry);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold text-red-600 hover:bg-red-50 hover:text-red-700 transition-colors cursor-pointer"
                title={tx('Permanently delete this order from shipping master', 'ही ऑर्डर कायमची हटवा')}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{tx('Delete Entry', 'नोंद हटवा')}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingEntry(null)}
                  className="px-4 py-2 rounded-xl text-xs font-semibold text-charcoal-light hover:bg-ivory cursor-pointer"
                >
                  {tx('Cancel', 'रद्द करा')}
                </button>
                <button
                  type="button"
                  onClick={handleSaveTracking}
                  disabled={savingEdit}
                  className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-charcoal text-white text-xs font-semibold hover:bg-charcoal/90 disabled:opacity-40 shadow-xs cursor-pointer"
                >
                  {savingEdit ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                  <span>{tx('Save & Update', 'सेव्ह करा')}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Quick Box & Weight Modal */}
      {boxModalEntry && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-lg w-full border border-border-warm shadow-2xl my-auto flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-border-warm p-4 sm:p-5 bg-white">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-gold/20 flex items-center justify-center text-gold-dark">
                  <Box className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-serif text-lg font-bold text-charcoal">
                    {tx('Package Box & Weight', 'पॅकेज बॉक्स आणि वजन')}
                  </h3>
                  <p className="text-xs text-charcoal-light">
                    Order #{boxModalEntry.order_number} · {boxModalEntry.customer_name || 'Customer'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBoxModalEntry(null)}
                className="p-1.5 rounded-lg text-charcoal-light hover:text-charcoal hover:bg-ivory cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="p-4 sm:p-6 space-y-4 text-xs sm:text-sm">
              <div className="text-xs text-charcoal-light">
                {tx(
                  'Choose a standard box preset or enter custom dimensions. This weight and box size is sent to Shiprocket for exact volumetric weight & courier freight calculations.',
                  'स्टँडर्ड बॉक्स निवडा किंवा स्वतः साईज टाका. शिपरोकेट अचूक कुरिअर खर्च काढण्यासाठी ही माहिती वापरेल.'
                )}
              </div>

              {/* 3 Presets Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {BOX_PRESETS.map((p) => {
                  const isSel = boxModalSpecs.preset_id === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        setBoxModalSpecs({
                          preset_id: p.id,
                          length: p.length,
                          breadth: p.breadth,
                          height: p.height,
                          weight_kg: p.weight_kg,
                        })
                      }
                      className={`p-3 rounded-2xl text-left border transition-all cursor-pointer relative ${
                        isSel
                          ? 'bg-gold/15 border-gold ring-2 ring-gold/30 shadow-xs'
                          : 'bg-ivory/30 border-border-warm hover:border-gold/50 hover:bg-ivory'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-xs text-charcoal">{tx(p.name, p.nameMr)}</span>
                        {isSel && <Check className="w-4 h-4 text-gold-dark" />}
                      </div>
                      <div className="text-[11px] text-charcoal-light/80 mt-0.5">{p.desc}</div>
                      <div className="mt-2 flex items-center justify-between text-xs font-mono font-semibold">
                        <span className="text-charcoal">{p.length} × {p.breadth} × {p.height} cm</span>
                        <span className="text-amber-900 bg-amber-100 px-1.5 py-0.5 rounded text-[11px]">
                          {p.weight_kg >= 1 ? `${p.weight_kg} kg` : `${Math.round(p.weight_kg * 1000)}g`}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Custom Dimensions Section */}
              <div className="p-3.5 rounded-2xl bg-ivory/50 border border-border-warm space-y-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-xs text-charcoal">
                    {tx('Custom Dimensions & Weight', 'कस्टम परिमाणे व वजन')}
                  </span>
                  <span className="text-[10px] text-charcoal-light font-mono">
                    Volumetric: {((boxModalSpecs.length * boxModalSpecs.breadth * boxModalSpecs.height) / 5000).toFixed(2)} kg
                  </span>
                </div>
                <div className="grid grid-cols-4 gap-2.5">
                  <div>
                    <label className="text-[11px] font-semibold text-charcoal-light block mb-1">
                      Length (cm)
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={boxModalSpecs.length}
                      onChange={(e) =>
                        setBoxModalSpecs((prev) => ({
                          ...prev,
                          preset_id: 'custom',
                          length: Number(e.target.value) || 1,
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono font-bold border border-border-warm rounded-xl bg-white focus:outline-none focus:border-gold"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-charcoal-light block mb-1">
                      Breadth (cm)
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={boxModalSpecs.breadth}
                      onChange={(e) =>
                        setBoxModalSpecs((prev) => ({
                          ...prev,
                          preset_id: 'custom',
                          breadth: Number(e.target.value) || 1,
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono font-bold border border-border-warm rounded-xl bg-white focus:outline-none focus:border-gold"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-charcoal-light block mb-1">
                      Height (cm)
                    </label>
                    <input
                      type="number"
                      min="1"
                      value={boxModalSpecs.height}
                      onChange={(e) =>
                        setBoxModalSpecs((prev) => ({
                          ...prev,
                          preset_id: 'custom',
                          height: Number(e.target.value) || 1,
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono font-bold border border-border-warm rounded-xl bg-white focus:outline-none focus:border-gold"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-semibold text-charcoal-light block mb-1">
                      Weight (kg)
                    </label>
                    <input
                      type="number"
                      step="0.05"
                      min="0.05"
                      value={boxModalSpecs.weight_kg}
                      onChange={(e) =>
                        setBoxModalSpecs((prev) => ({
                          ...prev,
                          preset_id: 'custom',
                          weight_kg: Number(e.target.value) || 0.2,
                        }))
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono font-bold border border-border-warm rounded-xl bg-white focus:outline-none focus:border-gold"
                    />
                  </div>
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-2.5 p-4 sm:p-5 border-t border-border-warm bg-ivory/20">
              <button
                type="button"
                onClick={() => setBoxModalEntry(null)}
                className="px-4 py-2 rounded-xl border border-border-warm text-xs font-semibold text-charcoal hover:bg-white"
              >
                {tx('Cancel', 'रद्द करा')}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (boxModalEntry) {
                    updateOrderPackage(boxModalEntry.order_number, boxModalSpecs);
                    setBoxModalEntry(null);
                  }
                }}
                className="px-5 py-2 rounded-xl bg-gold hover:bg-gold-light text-charcoal text-xs font-bold shadow-xs cursor-pointer"
              >
                {tx('Save & Apply', 'जतन करा')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Set Box & Weight Modal */}
      {bulkBoxModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-lg w-full border border-border-warm shadow-2xl my-auto flex flex-col overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Header */}
            <div className="flex items-center justify-between border-b border-border-warm p-4 sm:p-5 bg-white">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-gold/20 flex items-center justify-center text-gold-dark">
                  <Box className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-serif text-lg font-bold text-charcoal">
                    {tx('Batch Set Box & Weight', 'पॅकेज बॉक्स आणि वजन एकत्र बदला')}
                  </h3>
                  <p className="text-xs text-charcoal-light">
                    {tx(
                      `Applying to ${selectedIds.length} selected orders`,
                      `निवडलेल्या ${selectedIds.length} ऑर्डर्सवर लागू होईल`
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBulkBoxModalOpen(false)}
                className="p-1.5 rounded-lg text-charcoal-light hover:text-charcoal hover:bg-ivory cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Body */}
            <div className="p-4 sm:p-6 space-y-4 text-xs sm:text-sm">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                {BOX_PRESETS.map((p) => {
                  const isSel = bulkBoxPresetId === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setBulkBoxPresetId(p.id)}
                      className={`p-3 rounded-2xl text-left border transition-all cursor-pointer ${
                        isSel
                          ? 'bg-gold/15 border-gold ring-2 ring-gold/30 shadow-xs'
                          : 'bg-ivory/30 border-border-warm hover:border-gold/50'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-xs text-charcoal">{tx(p.name, p.nameMr)}</span>
                        {isSel && <Check className="w-4 h-4 text-gold-dark" />}
                      </div>
                      <div className="text-[11px] text-charcoal-light/80 mt-0.5">{p.desc}</div>
                      <div className="mt-2 flex items-center justify-between text-xs font-mono font-semibold">
                        <span className="text-charcoal">{p.length} × {p.breadth} × {p.height} cm</span>
                        <span className="text-amber-900 bg-amber-100 px-1.5 py-0.5 rounded text-[11px]">
                          {p.weight_kg >= 1 ? `${p.weight_kg} kg` : `${Math.round(p.weight_kg * 1000)}g`}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Footer */}
            <div className="flex items-center justify-end gap-2.5 p-4 sm:p-5 border-t border-border-warm bg-ivory/20">
              <button
                type="button"
                onClick={() => setBulkBoxModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-border-warm text-xs font-semibold text-charcoal hover:bg-white"
              >
                {tx('Cancel', 'रद्द करा')}
              </button>
              <button
                type="button"
                onClick={() => {
                  const foundPreset =
                    BOX_PRESETS.find(
                      (p) => p.id === bulkBoxPresetId || (bulkBoxPresetId === 'medium' && p.id === 'standard')
                    ) || BOX_PRESETS[0];
                  const targetSpecs: PackageSpecs = {
                    preset_id: foundPreset.id,
                    length: foundPreset.length,
                    breadth: foundPreset.breadth,
                    height: foundPreset.height,
                    weight_kg: foundPreset.weight_kg,
                  };
                  const selectedEntries = entries.filter((e) => selectedIds.includes(e.id));
                  selectedEntries.forEach((e) => {
                    updateOrderPackage(e.order_number, targetSpecs);
                  });
                  setBulkBoxModalOpen(false);
                }}
                className="px-5 py-2 rounded-xl bg-gold hover:bg-gold-light text-charcoal text-xs font-bold shadow-xs cursor-pointer"
              >
                {tx(`Apply to ${selectedIds.length} Orders`, `${selectedIds.length} ऑर्डर्सवर लागू करा`)}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Update Pickup Date Modal */}
      {bulkDateModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-md w-full border border-border-warm shadow-2xl my-auto flex flex-col max-h-[min(90vh,640px)] overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Sticky Header */}
            <div className="flex items-center justify-between border-b border-border-warm p-4 sm:p-5 shrink-0 bg-white">
              <div className="flex items-center gap-2">
                <div className="w-8 h-8 rounded-full bg-gold/20 flex items-center justify-center text-gold">
                  <Calendar className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="font-serif text-lg font-bold text-charcoal">
                    {tx('Bulk Update Pickup Date', 'पिकअप तारीख एकत्र बदला')}
                  </h3>
                  <p className="text-xs text-charcoal-light">
                    {tx(
                      `Updating pickup timestamp for ${selectedIds.length} selected orders`,
                      `निवडलेल्या ${selectedIds.length} ऑर्डर्सची पिकअप तारीख बदलत आहे`
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setBulkDateModalOpen(false)}
                className="p-1 rounded-lg text-charcoal-light hover:text-charcoal hover:bg-ivory cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="p-4 sm:p-5 space-y-4 text-xs sm:text-sm overflow-y-auto overscroll-contain flex-1 min-h-0">
              <div className="p-3 bg-amber-50 rounded-2xl border border-amber-200 text-amber-900 text-xs">
                {tx(
                  'This will update the pickup date/time for all selected orders and mark them as Picked Up in the shipping log.',
                  'यामुळे सर्व निवडलेल्या ऑर्डर्सची पिकअप तारीख बदलेल आणि त्या पिकअप झालेल्या नोंदी म्हणून अपडेट होतील.'
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-charcoal mb-1.5">
                  {tx('Select Target Pickup Date', 'पिकअप तारीख निवडा')}
                </label>
                <input
                  type="date"
                  value={bulkTargetDate}
                  onChange={(e) => setBulkTargetDate(e.target.value)}
                  className="w-full border border-border-warm rounded-xl px-3.5 py-2.5 bg-ivory/40 focus:outline-none focus:border-gold font-mono font-medium text-charcoal"
                />
              </div>

              {/* Quick Preset Buttons */}
              <div className="flex items-center gap-2 pt-1 flex-wrap">
                <button
                  type="button"
                  onClick={() => setBulkTargetDate(getTodayDateStr())}
                  className={`px-3 py-1.5 rounded-xl text-xs font-medium border transition-colors cursor-pointer ${
                    bulkTargetDate === getTodayDateStr()
                      ? 'bg-charcoal text-white border-charcoal'
                      : 'border-border-warm bg-white text-charcoal hover:bg-ivory'
                  }`}
                >
                  {tx('Today (आज)', 'आज')}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const d = new Date();
                    d.setDate(d.getDate() - 1);
                    const pad = (n: number) => String(n).padStart(2, '0');
                    setBulkTargetDate(`${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`);
                  }}
                  className="px-3 py-1.5 rounded-xl text-xs font-medium border border-border-warm bg-white text-charcoal hover:bg-ivory transition-colors cursor-pointer"
                >
                  {tx('Yesterday (काल)', 'काल')}
                </button>
              </div>
            </div>

            {/* Sticky Footer */}
            <div className="flex items-center justify-end gap-2 p-4 sm:p-5 border-t border-border-warm shrink-0 bg-ivory/30">
              <button
                type="button"
                onClick={() => setBulkDateModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-charcoal-light hover:bg-ivory cursor-pointer"
              >
                {tx('Cancel', 'रद्द करा')}
              </button>
              <button
                type="button"
                disabled={bulkBusy || !bulkTargetDate}
                onClick={() => handleBulkUpdateDates(bulkTargetDate)}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-charcoal text-white text-xs font-semibold hover:bg-charcoal/90 disabled:opacity-40 shadow-xs cursor-pointer"
              >
                {bulkBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                <span>
                  {tx(
                    `Update ${selectedIds.length} Orders`,
                    `${selectedIds.length} ऑर्डर्स अपडेट करा`
                  )}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Shiprocket PDF Cropper Modal */}
      {cropModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-lg w-full border border-border-warm shadow-2xl my-auto flex flex-col max-h-[min(90vh,700px)] overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Sticky Header */}
            <div className="flex items-center justify-between p-4 sm:p-5 border-b border-border-warm shrink-0 bg-white">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-xl bg-amber-100 text-amber-800">
                  <Scissors className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-charcoal">
                    {tx('Shiprocket Label Cropper & A4 Tiler', 'शिपरोकेट लेबल क्रॉपर आणि A4 शीट')}
                  </h3>
                  <p className="text-xs text-charcoal-light">
                    {tx('Crops out transport labels and packs 4 labels on 1 A4 page', 'ट्रान्सपोर्ट लेबल्स क्रॉप करून एका A4 वर ४ लेबल्स बसवा')}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => {
                  setCropModalOpen(false);
                  setCropFile(null);
                }}
                className="p-1.5 rounded-lg text-charcoal-light hover:text-charcoal hover:bg-ivory transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="p-4 sm:p-6 space-y-4 overflow-y-auto overscroll-contain flex-1 min-h-0">
              {/* File upload input */}
              <div>
                <label className="block text-xs font-semibold text-charcoal mb-1.5">
                  {tx('Upload Shiprocket Combined Label PDF:', 'शिपरोकेट कम्बाईंड लेबल PDF अपलोड करा:')}
                </label>
                <div className="border-2 border-dashed border-border-warm hover:border-gold rounded-2xl p-6 text-center bg-ivory/40 transition-colors">
                  <input
                    type="file"
                    accept=".pdf,application/pdf"
                    onChange={(e) => {
                      if (e.target.files && e.target.files[0]) {
                        setCropFile(e.target.files[0]);
                      }
                    }}
                    className="hidden"
                    id="shiprocket-pdf-upload"
                  />
                  <label htmlFor="shiprocket-pdf-upload" className="cursor-pointer block">
                    <Upload className="w-8 h-8 text-gold mx-auto mb-2" />
                    {cropFile ? (
                      <div>
                        <span className="text-xs font-bold text-charcoal block truncate max-w-xs mx-auto">
                          📄 {cropFile.name}
                        </span>
                        <span className="text-[11px] text-emerald-600 font-semibold mt-1 inline-block">
                          {tx('File selected ✓ Click Generate below', 'फाईल निवडली ✓ खाली क्लिक करा')}
                        </span>
                      </div>
                    ) : (
                      <div>
                        <span className="text-xs font-semibold text-charcoal hover:text-gold block">
                          {tx('Click to choose Shiprocket PDF file', 'शिपरोकेट PDF फाईल निवडण्यासाठी क्लिक करा')}
                        </span>
                        <span className="text-[11px] text-charcoal-light block mt-0.5">
                          {tx('(e.g. combined_label_invoice_....pdf)', '(उदा. combined_label_invoice_....pdf)')}
                        </span>
                      </div>
                    )}
                  </label>
                </div>
              </div>

              {/* Layout option */}
              <div>
                <label className="block text-xs font-semibold text-charcoal mb-1.5">
                  {tx('Choose Print Layout:', 'प्रिंट लेआउट निवडा:')}
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setCropLayout('8_on_1')}
                    className={`p-3 rounded-2xl border text-left transition-all ${
                      cropLayout === '8_on_1'
                        ? 'border-gold bg-gold/10 ring-2 ring-gold/30'
                        : 'border-border-warm bg-white hover:bg-ivory'
                    }`}
                  >
                    <div className="font-bold text-xs text-charcoal">
                      {tx('8 Labels per A4 (Best)', 'A4 वर ८ लेबल्स')}
                    </div>
                    <div className="text-[10px] text-charcoal-light mt-0.5">
                      {tx('2x4 Grid · Zero waste · 8 orders per page', '२x४ ग्रिड · झिरो वेस्ट · ८ ऑर्डर्स')}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setCropLayout('4_on_1')}
                    className={`p-3 rounded-2xl border text-left transition-all ${
                      cropLayout === '4_on_1'
                        ? 'border-gold bg-gold/10 ring-2 ring-gold/30'
                        : 'border-border-warm bg-white hover:bg-ivory'
                    }`}
                  >
                    <div className="font-bold text-xs text-charcoal">
                      {tx('4 Labels per A4', 'A4 वर ४ लेबल्स')}
                    </div>
                    <div className="text-[10px] text-charcoal-light mt-0.5">
                      {tx('2x2 Grid · Medium size', '२x२ ग्रिड · मध्यम आकार')}
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => setCropLayout('2_on_1')}
                    className={`p-3 rounded-2xl border text-left transition-all ${
                      cropLayout === '2_on_1'
                        ? 'border-gold bg-gold/10 ring-2 ring-gold/30'
                        : 'border-border-warm bg-white hover:bg-ivory'
                    }`}
                  >
                    <div className="font-bold text-xs text-charcoal">
                      {tx('2 Labels per A4', 'A4 वर २ लेबल्स')}
                    </div>
                    <div className="text-[10px] text-charcoal-light mt-0.5">
                      {tx('Large 1:1 original size · Extra big', '१:१ मूळ आकार')}
                    </div>
                  </button>
                </div>
              </div>

              {/* Info alert */}
              <div className="bg-amber-50/70 border border-amber-200/80 rounded-xl p-3 text-[11px] text-amber-900 space-y-1">
                <div className="font-semibold flex items-center gap-1 text-amber-950">
                  <CheckCircle2 className="w-3.5 h-3.5 text-amber-600" />
                  {tx('What this does:', 'हे काय करते:')}
                </div>
                <p className="leading-relaxed">
                  {tx(
                    '• Crops the exact courier shipping label (AWB, order barcodes, delivery & return addresses).\n• Strips out the product price table, tax invoice, and footer terms completely.\n• Perfectly arranges 4 labels on a single A4 page for fast printing!',
                    '• कुरिअर शिपिंग लेबल (AWB, बारकोड, पत्ते) अचूक क्रॉप करते.\n• प्रॉडक्ट प्राईस टेबल, टॅक्स इन्व्हॉईस आणि अटी पूर्णपणे काढून टाकते.\n• एका A4 वर ४ लेबल्स व्यवस्थित सेट करते!'
                  )}
                </p>
              </div>
            </div>

            {/* Sticky Footer */}
            <div className="flex items-center justify-end gap-2 p-4 sm:p-5 border-t border-border-warm shrink-0 bg-ivory/30">
              <button
                type="button"
                onClick={() => {
                  setCropModalOpen(false);
                  setCropFile(null);
                }}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-charcoal-light hover:bg-ivory transition-colors cursor-pointer"
              >
                {tx('Cancel', 'रद्द करा')}
              </button>
              <button
                type="button"
                disabled={croppingBusy || !cropFile}
                onClick={handleCropSubmit}
                className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-charcoal text-white text-xs font-bold hover:bg-charcoal/90 disabled:opacity-40 transition-colors shadow-xs cursor-pointer"
              >
                {croppingBusy ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin text-gold" />
                    <span>{tx('Cropping Labels…', 'क्रॉप होत आहे…')}</span>
                  </>
                ) : (
                  <>
                    <Scissors className="w-4 h-4 text-gold" />
                    <span>{tx('Generate & Download Cropped A4 PDF', 'क्रॉप केलेले A4 PDF डाऊनलोड करा')}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Shiprocket Dispatch & Courier Selection Modal */}
      {srDispatchOpen && (() => {
        const totalFreight = srOrders.reduce((sum, o) => sum + (o.selected_courier?.rate || 0), 0);
        const isBalanceInsufficient = srWalletBalance !== null && srWalletBalance < totalFreight;

        return (
          <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
            <div className="bg-white rounded-3xl max-w-5xl xl:max-w-6xl w-full p-5 sm:p-7 shadow-2xl border border-border-warm space-y-5 my-6 animate-in fade-in zoom-in-95 duration-150">
              {/* Header */}
              <div className="flex items-center justify-between pb-3 border-b border-border-warm gap-3 flex-wrap">
                <div className="flex items-center gap-2.5">
                  <div className="p-2.5 rounded-2xl bg-purple-100 text-purple-700">
                    <Rocket className="w-5 h-5" />
                  </div>
                  <div>
                    <h3 className="text-base sm:text-lg font-bold text-charcoal flex items-center gap-2">
                      <span>{tx('Shiprocket Dispatch & Courier Allocation', 'शिपरोकेट डिस्पॅच आणि कुरिअर निवड')}</span>
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-purple-50 text-purple-700 border border-purple-200">
                        Live API
                      </span>
                    </h3>
                    <p className="text-xs text-charcoal-light">
                      {tx('Review and select delivery partners for each parcel before confirming AWBs', 'AWB बनवण्यापूर्वी प्रत्येक पार्सलसाठी डिलिव्हरी पार्टनर तपासा आणि निवडा')}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-2.5 flex-wrap">
                  {srWalletBalance !== null && (
                    <div className="flex items-center gap-2">
                      <div
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border transition-colors ${
                          isBalanceInsufficient
                            ? 'bg-red-50 text-red-700 border-red-300'
                            : 'bg-emerald-50 text-emerald-800 border-emerald-300'
                        }`}
                        title="Current Shiprocket Prepaid Wallet Balance"
                      >
                        <Wallet className="w-3.5 h-3.5 text-current" />
                        <span>{tx('Wallet Balance:', 'वॉलेट शिल्लक:')} </span>
                        <span className="font-mono text-sm font-extrabold">₹{srWalletBalance.toFixed(2)}</span>
                      </div>

                      <a
                        href="https://app.shiprocket.in/recharge-wallet"
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-purple-100 hover:bg-purple-200 text-purple-900 text-xs font-bold transition-colors cursor-pointer"
                        title={tx('Open Shiprocket to recharge wallet', 'वॉलेट रिचार्ज करण्यासाठी शिपरोकेट उघडा')}
                      >
                        <span>{tx('+ Recharge', '+ रिचार्ज')}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setSrDispatchOpen(false);
                      setSrSuccessData(null);
                    }}
                    className="p-1.5 rounded-xl hover:bg-ivory text-charcoal-light hover:text-charcoal transition-colors cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>
              </div>

              {/* Content State: Loading / Checking Rates */}
              {srCheckingRates && (
                <div className="py-16 text-center space-y-3">
                  <Loader2 className="w-8 h-8 animate-spin text-purple-600 mx-auto" />
                  <div className="text-sm font-bold text-charcoal">
                    {tx('Checking Courier Serviceability & Live Rates…', 'कुरिअर सर्व्हिस आणि चालू दर तपासत आहे…')}
                  </div>
                  <div className="text-xs text-charcoal-light max-w-md mx-auto">
                    {tx('Contacting Shiprocket for available surface & air couriers (Delhivery, DTDC, Xpressbees, Blue Dart) from Kamothe (410209)…', 'कामोठे (४१०२०९) वरून उपलब्ध कुरिअर्सचे थेट दर मिळवत आहोत…')}
                  </div>
                </div>
              )}

              {/* Content State: Booking Success */}
              {srSuccessData && !srCheckingRates && (
                <div className="space-y-5">
                  <div className="bg-emerald-50 border border-emerald-300 rounded-2xl p-4 flex items-start gap-3 text-emerald-950">
                    <CheckCircle2 className="w-5 h-5 text-emerald-600 flex-shrink-0 mt-0.5" />
                    <div className="text-xs sm:text-sm space-y-1">
                      <div className="font-bold">
                        {tx(
                          'Shipments Booked Successfully on Shiprocket! ✓',
                          'शिपरोकेटवर शिपमेंट्स यशस्वीरित्या बुक झाल्या! ✓'
                        )}
                      </div>
                      <div className="text-emerald-800">
                        {tx(
                          'AWB numbers are registered, shipping master is updated to Picked Up, and your clean 8-on-1 A4 labels have been prepared.',
                          'AWB नंबर जोडले गेले आहेत, शिपिंग मास्टर अपडेट झाले आहे आणि ८-ऑन-१ A4 लेबल्स तयार झाली आहेत.'
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Booked Parcels List */}
                  <div className="border border-border-warm rounded-2xl overflow-hidden max-h-60 overflow-y-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-ivory text-charcoal font-semibold border-b border-border-warm">
                        <tr>
                          <th className="py-2.5 px-3">Order #</th>
                          <th className="py-2.5 px-3">Assigned Courier</th>
                          <th className="py-2.5 px-3">AWB Tracking #</th>
                          <th className="py-2.5 px-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-warm">
                        {srSuccessData.results.map((res: any, idx: number) => (
                          <tr key={idx} className="hover:bg-ivory/50">
                            <td className="py-2 px-3 font-bold text-charcoal">#{res.order_number}</td>
                            <td className="py-2 px-3 text-charcoal font-medium">{res.courier_name || '—'}</td>
                            <td className="py-2 px-3 font-mono font-bold text-sky-700">
                              {res.awb_code ? (
                                <a
                                  href={res.tracking_url || `https://shiprocket.co/tracking/${res.awb_code}`}
                                  target="_blank"
                                  rel="noreferrer"
                                  className="hover:underline flex items-center gap-1"
                                >
                                  <span>{res.awb_code}</span>
                                  <ExternalLink className="w-3 h-3 text-sky-600" />
                                </a>
                              ) : (
                                <span className="text-red-600">{res.error || 'Failed'}</span>
                              )}
                            </td>
                            <td className="py-2 px-3">
                              {res.success ? (
                                <span className="inline-flex items-center gap-1 text-[11px] font-bold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                                  <Check className="w-3 h-3" /> Booked
                                </span>
                              ) : (
                                <span className="text-[11px] font-bold text-red-600">Failed</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Primary Action Buttons */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                    {srSuccessData.cropped_pdf_base64 && (
                      <button
                        type="button"
                        onClick={() =>
                          downloadBase64Pdf(
                            srSuccessData.cropped_pdf_base64!,
                            `Shiprocket_Labels_8_on_A4_${Date.now()}.pdf`
                          )
                        }
                        className="inline-flex items-center justify-center gap-2 p-3.5 rounded-2xl bg-gold hover:bg-gold-light text-charcoal font-bold text-xs sm:text-sm shadow-sm transition-all cursor-pointer"
                      >
                        <Scissors className="w-4 h-4 text-charcoal" />
                        <span>{tx('Download 8-on-1 Clean Labels PDF (A4)', '८-ऑन-१ A4 लेबल्स डाऊनलोड करा')}</span>
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={manifestBusy}
                      onClick={handlePrintShiprocketManifestFromModal}
                      className="inline-flex items-center justify-center gap-2 p-3.5 rounded-2xl bg-sky-600 hover:bg-sky-500 text-white font-bold text-xs sm:text-sm shadow-sm transition-all cursor-pointer disabled:opacity-50"
                    >
                      {manifestBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <FileText className="w-4 h-4" />}
                      <span>{tx('Print Refined Manifest (Whitespace Cut A4)', 'रिफाईंड मॅनिफेस्ट डाऊनलोड करा (झिरो वेस्ट A4)')}</span>
                    </button>

                    <div className="col-span-1 sm:col-span-2 flex items-center justify-between text-xs text-charcoal-light bg-ivory/60 px-3.5 py-2.5 rounded-xl border border-border-warm/60 flex-wrap gap-2">
                      <span>{tx('Need custom cuts or multi-manifest combining from dashboard?', 'डॅशबोर्डवरून घेतलेले अनेक मॅनिफेस्ट एकत्र जोडायचे आहेत का?')}</span>
                      <a
                        href="/admin/print-center"
                        target="_blank"
                        rel="noreferrer"
                        className="font-semibold text-purple-700 hover:text-purple-900 hover:underline inline-flex items-center gap-1"
                      >
                        <span>{tx('Open Print Center', 'प्रिंट सेंटर उघडा')}</span>
                        <ExternalLink className="w-3 h-3" />
                      </a>
                    </div>
                  </div>

                  <div className="flex justify-end pt-2 border-t border-border-warm">
                    <button
                      type="button"
                      onClick={() => {
                        setSrDispatchOpen(false);
                        setSrSuccessData(null);
                      }}
                      className="px-5 py-2.5 rounded-xl bg-charcoal text-white text-xs font-semibold hover:bg-charcoal/90 transition-colors"
                    >
                      {tx('Done & Return to Shipping Master', 'पूर्ण झाले')}
                    </button>
                  </div>
                </div>
              )}

              {/* Content State: Interactive Selection Table */}
              {!srCheckingRates && !srSuccessData && (
                <div className="space-y-4">
                  {/* Insufficient Balance Alert Banner */}
                  {isBalanceInsufficient && (
                    <div className="bg-red-50 border border-red-300 rounded-2xl p-4 flex items-start gap-3 text-red-950 animate-in fade-in duration-150">
                      <AlertTriangle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
                      <div className="flex-1 space-y-1">
                        <div className="text-xs sm:text-sm font-bold text-red-900 flex items-center gap-2 flex-wrap">
                          <span>{tx('Insufficient Wallet Balance to Book All Shipments!', 'सर्व शिपमेंट्स बुक करण्यासाठी अपुरा वॉलेट बॅलन्स!')}</span>
                          <span className="font-mono text-xs bg-red-100 text-red-800 px-2 py-0.5 rounded-full border border-red-200">
                            {tx('Short by:', 'कमी:')} ₹{(totalFreight - (srWalletBalance || 0)).toFixed(2)}
                          </span>
                        </div>
                        <p className="text-xs text-red-800 leading-relaxed">
                          {tx(
                            `Total estimated freight for these ${srOrders.length} orders is ₹${totalFreight.toFixed(2)}, but your current Shiprocket wallet has only ₹${srWalletBalance?.toFixed(2)}. Shiprocket requires sufficient prepaid balance to assign AWBs. Please recharge at least ₹${Math.ceil(totalFreight - (srWalletBalance || 0))} into your wallet before booking.`,
                            `या ${srOrders.length} ऑर्डर्सचा एकूण कुरिअर खर्च ₹${totalFreight.toFixed(2)} आहे, पण तुमच्या शिपरोकेट वॉलेटमध्ये फक्त ₹${srWalletBalance?.toFixed(2)} शिल्लक आहेत. AWB तयार करण्यासाठी कृपया शिपरोकेट वॉलेटमध्ये किमान ₹${Math.ceil(totalFreight - (srWalletBalance || 0))} रिचार्ज करा.`
                          )}
                        </p>
                      </div>
                      <a
                        href="https://app.shiprocket.in/recharge-wallet"
                        target="_blank"
                        rel="noreferrer"
                        className="px-3.5 py-2 rounded-xl bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition-all shadow-xs flex-shrink-0 flex items-center gap-1.5 cursor-pointer"
                      >
                        <span>{tx('Recharge Now', 'आता रिचार्ज करा')}</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  )}

                  {/* Batch Preferences Bar */}
                  <div className="flex items-center justify-between flex-wrap gap-2 p-3 rounded-2xl bg-purple-50/60 border border-purple-200 text-xs">
                    <div className="font-semibold text-purple-900 flex items-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-purple-600" />
                      <span>{tx('Quick Bulk Courier Selection:', 'जलद कुरिअर निवड:')}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => handleBulkSetCourierPreference('delhivery')}
                        className="px-3 py-1.5 rounded-xl bg-white border border-purple-300 text-purple-900 font-bold hover:bg-purple-100 transition-colors cursor-pointer"
                      >
                        {tx('Prefer Delhivery Surface', 'सर्व्हिस: दिल्लीवरी प्राधान्य')}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleBulkSetCourierPreference('cheapest')}
                        className="px-3 py-1.5 rounded-xl bg-white border border-purple-300 text-purple-900 font-bold hover:bg-purple-100 transition-colors cursor-pointer"
                      >
                        {tx('Pick Cheapest for All', 'सर्वात स्वस्त कुरिअर निवडा')}
                      </button>
                    </div>
                  </div>

                  {/* Orders Table */}
                  <div className="border border-border-warm rounded-2xl overflow-hidden max-h-96 overflow-y-auto">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-ivory text-charcoal font-semibold border-b border-border-warm sticky top-0 z-10">
                        <tr>
                          <th className="py-2.5 px-3 w-16">Order #</th>
                          <th className="py-2.5 px-3 min-w-[240px]">Customer & Delivery Address</th>
                          <th className="py-2.5 px-3 w-20">Pincode</th>
                          <th className="py-2.5 px-3 min-w-[170px]">Box & Weight</th>
                          <th className="py-2.5 px-3 w-24">{tx('Order Value (₹)', 'ऑर्डर किंमत (₹)')}</th>
                          <th className="py-2.5 px-3 min-w-[270px]">Select Delivery Partner</th>
                          <th className="py-2.5 px-3 w-24">Freight (₹)</th>
                          <th className="py-2.5 px-3 w-24">Est. Delivery</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border-warm">
                        {srOrders.map((ord: any) => (
                          <tr key={ord.order_number} className="hover:bg-ivory/40">
                            <td className="py-2.5 px-3 font-bold text-charcoal">#{ord.order_number}</td>
                            <td className="py-2.5 px-3 min-w-[240px] max-w-[320px]">
                              <div className="font-semibold text-charcoal flex items-center gap-1.5 flex-wrap">
                                <span>{ord.customer_name}</span>
                                {ord.customer_mobile && (
                                  <span className="text-[10px] font-mono font-normal text-charcoal-light bg-black/5 px-1.5 py-0.2 rounded">
                                    {ord.customer_mobile}
                                  </span>
                                )}
                              </div>
                              {ord.customer_address ? (
                                <div
                                  className="text-[11px] text-charcoal-light leading-snug line-clamp-2 mt-0.5 whitespace-pre-line"
                                  title={ord.customer_address}
                                >
                                  {ord.customer_address}
                                </div>
                              ) : ord.customer_city ? (
                                <div className="text-[11px] text-charcoal-light mt-0.5">{ord.customer_city}</div>
                              ) : (
                                <div className="text-[10px] text-amber-700 italic mt-0.5">
                                  {tx('No address found', 'पत्ता उपलब्ध नाही')}
                                </div>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-mono font-bold text-charcoal">
                              {ord.customer_pincode ? ord.customer_pincode.replace(/\D/g, '').slice(-6) : '—'}
                            </td>
                            <td className="py-2.5 px-3 min-w-[170px]">
                              <div className="space-y-1.5">
                                <select
                                  value={
                                    ord.box_preset === 'medium'
                                      ? 'standard'
                                      : ord.box_preset || 'standard'
                                  }
                                  onChange={(e) =>
                                    handleUpdateOrderBoxInShiprocketModal(
                                      ord.order_number,
                                      e.target.value
                                    )
                                  }
                                  className="w-full border border-border-warm rounded-lg px-2 py-1 text-[11px] font-semibold bg-white text-charcoal focus:outline-none focus:border-purple-600 focus:ring-1 focus:ring-purple-600/30"
                                >
                                  {BOX_PRESETS.map((p) => (
                                    <option key={p.id} value={p.id}>
                                      {p.name} ({p.length}×{p.breadth}×{p.height} cm)
                                    </option>
                                  ))}
                                  <option value="custom">Custom Dimensions...</option>
                                </select>
                                <div className="flex items-center gap-1.5 text-[11px]">
                                  <span className="text-charcoal-light font-medium">{tx('Wt:', 'वजन:')}</span>
                                  <div className="relative inline-flex items-center">
                                    <input
                                      type="number"
                                      step="0.05"
                                      min="0.05"
                                      max="20"
                                      value={ord.weight_kg ?? 0.2}
                                      onChange={(e) => {
                                        const val = parseFloat(e.target.value);
                                        if (!isNaN(val) && val > 0) {
                                          handleUpdateOrderBoxInShiprocketModal(
                                            ord.order_number,
                                            ord.box_preset || 'custom',
                                            { weight_kg: val }
                                          );
                                        }
                                      }}
                                      className="w-16 px-1.5 py-0.5 text-xs font-mono font-bold border border-border-warm rounded bg-white text-charcoal focus:outline-none focus:border-purple-600"
                                    />
                                    <span className="text-[10px] text-charcoal-light ml-1 font-mono">kg</span>
                                  </div>
                                  {srRateRecalculating[ord.order_number] && (
                                    <Loader2 className="w-3.5 h-3.5 text-purple-600 animate-spin flex-shrink-0" />
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 w-24 whitespace-nowrap">
                              <div className="relative inline-flex items-center">
                                <span className="text-emerald-700 font-bold text-xs mr-1">₹</span>
                                <input
                                  type="number"
                                  min="1"
                                  value={ord.declared_value ?? 299}
                                  onChange={(e) => {
                                    const val = parseFloat(e.target.value);
                                    if (!isNaN(val) && val > 0) {
                                      handleUpdateOrderAmountInShiprocketModal(ord.order_number, val);
                                    }
                                  }}
                                  className="w-16 px-1.5 py-0.5 text-xs font-mono font-bold border border-border-warm rounded bg-white text-emerald-800 focus:outline-none focus:border-purple-600"
                                  title={tx('Order bill amount sent to Shiprocket', 'शिपरोकेटला जाणारी बिल रक्कम')}
                                />
                              </div>
                            </td>
                            <td className="py-2.5 px-3 min-w-[270px]">
                              {ord.error ? (
                                <span className="text-[11px] text-red-600 font-medium">{ord.error}</span>
                              ) : ord.available_couriers && ord.available_couriers.length > 0 ? (
                                <select
                                  value={ord.selected_courier?.courier_company_id || ''}
                                  onChange={(e) =>
                                    handleSelectCourierForOrder(
                                      ord.order_number,
                                      Number(e.target.value)
                                    )
                                  }
                                  className="border border-border-warm rounded-xl px-3 py-1.5 text-xs bg-white text-charcoal font-medium focus:outline-none focus:border-purple-600 focus:ring-1 focus:ring-purple-600/30 w-full min-w-[260px]"
                                >
                                  {ord.available_couriers.map((c: any) => (
                                    <option key={c.courier_company_id} value={c.courier_company_id}>
                                      {c.courier_name} — ₹{c.rate} ({c.etd})
                                    </option>
                                  ))}
                                </select>
                              ) : (
                                <span className="text-[11px] text-amber-700">No couriers serviceable</span>
                              )}
                            </td>
                            <td className="py-2.5 px-3 font-bold font-mono text-charcoal">
                              {ord.selected_courier ? `₹${ord.selected_courier.rate}` : '—'}
                            </td>
                            <td className="py-2.5 px-3 text-[11px] text-charcoal-light">
                              {ord.selected_courier?.etd || '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Pickup Location & Summary Banner */}
                  <div className="flex items-center justify-between flex-wrap gap-3 text-xs text-charcoal-light px-1 pt-1">
                    <div>
                      <span>{tx('Pickup Location:', 'पिकअप ठिकाण:')} </span>
                      <strong className="text-charcoal">My Shop (Kamothe, 410209)</strong>
                      <span className="ml-2 font-mono">· Mob: 9773915478</span>
                    </div>
                    <div className="flex items-center gap-4 flex-wrap">
                      <div>
                        <span>{tx('Total Orders to Book:', 'एकूण ऑर्डर्स:')} </span>
                        <strong className="text-purple-900 font-bold font-mono">{srOrders.length}</strong>
                      </div>
                      <div>
                        <span>{tx('Estimated Freight:', 'अंदाजे कुरिअर खर्च:')} </span>
                        <strong className="text-emerald-800 font-bold font-mono text-sm">
                          ₹{totalFreight.toFixed(2)}
                        </strong>
                      </div>
                      {srWalletBalance !== null && (
                        <div>
                          <span>{tx('Wallet Balance:', 'वॉलेट शिल्लक:')} </span>
                          <strong className={`font-mono text-sm font-bold ${isBalanceInsufficient ? 'text-red-600' : 'text-emerald-700'}`}>
                            ₹{srWalletBalance.toFixed(2)}
                          </strong>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Footer Controls */}
                  <div className="flex items-center justify-end gap-3 pt-3 border-t border-border-warm">
                    <button
                      type="button"
                      onClick={() => setSrDispatchOpen(false)}
                      className="px-4 py-2 rounded-xl text-xs font-semibold text-charcoal-light hover:bg-ivory transition-colors cursor-pointer"
                    >
                      {tx('Cancel', 'रद्द करा')}
                    </button>

                    <button
                      type="button"
                      disabled={srBooking || isBalanceInsufficient || srOrders.every((o) => !o.selected_courier)}
                      onClick={handleConfirmShiprocketBooking}
                      className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs sm:text-sm font-bold transition-all shadow-md cursor-pointer disabled:opacity-40"
                      title={isBalanceInsufficient ? tx('Please recharge your Shiprocket wallet before booking', 'कृपया आधी शिपरोकेट वॉलेट रिचार्ज करा') : ''}
                    >
                      {srBooking ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin text-white" />
                          <span>{tx('Booking Shipments & Generating AWBs…', 'बुक होत आहे…')}</span>
                        </>
                      ) : isBalanceInsufficient ? (
                        <>
                          <AlertTriangle className="w-4 h-4 text-amber-300" />
                          <span>
                            {tx(
                              `Recharge Required (Short by ₹${(totalFreight - (srWalletBalance || 0)).toFixed(2)})`,
                              `रिचार्ज आवश्यक (कमी: ₹${(totalFreight - (srWalletBalance || 0)).toFixed(2)})`
                            )}
                          </span>
                        </>
                      ) : (
                        <>
                          <Rocket className="w-4 h-4 text-amber-300" />
                          <span>
                            {tx(
                              `Confirm & Book ${srOrders.length} Shipments`,
                              `${srOrders.length} शिपमेंट्स बुक करा`
                            )}
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {/* Handover Accountability Modal (Staff Dispatch Handover to Courier Person) */}
      {handoverModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overflow-y-auto">
          <div className="bg-white rounded-3xl max-w-md w-full border border-border-warm shadow-2xl my-auto flex flex-col max-h-[min(90vh,640px)] overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            {/* Sticky Header */}
            <div className="flex items-center justify-between p-4 sm:p-5 border-b border-border-warm shrink-0 bg-white">
              <div className="flex items-center gap-2">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center font-bold">
                  <Truck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-serif text-base sm:text-lg font-bold text-charcoal">
                    {tx('Courier Handover & Accountability', 'कुरिअर हँडओव्हर व जबाबदारी नोंद')}
                  </h3>
                  <p className="text-xs text-charcoal-light">
                    {tx(
                      `Marking ${handoverTargetIds.length} parcel(s) as Out for Delivery`,
                      `${handoverTargetIds.length} पार्सल कुरिअरकडे दिल्याचा दिनांक व वेळ नोंदवा`
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setHandoverModalOpen(false)}
                className="p-1 rounded-lg text-charcoal-light hover:text-charcoal hover:bg-ivory cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="p-4 sm:p-5 space-y-4 text-xs sm:text-sm overflow-y-auto overscroll-contain flex-1 min-h-0">
              <div className="p-3 rounded-2xl bg-indigo-50/70 border border-indigo-200/80 text-indigo-900 text-xs leading-relaxed space-y-1">
                <div className="font-bold flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-indigo-700" />
                  <span>{tx('Proof of Dispatch & Time Tracking', 'डिस्पॅच पुरावा व वेळ नोंद')}</span>
                </div>
                <p>
                  {tx(
                    'Logging the exact dispatch timestamp and carrier person name guarantees shop accountability. The status is marked as Out for Delivery.',
                    'पार्सल दुकानातून निघताना अचूक वेळ आणि कुरिअर व्यक्तीचे नाव नोंदवल्याने पार्सल सुरक्षिततेची पूर्ण नोंद राहते.'
                  )}
                </p>
              </div>

              {/* Handover Person */}
              <div>
                <label className="block text-xs font-bold text-charcoal mb-1">
                  {tx('Handed to Courier Person / Agent', 'पार्सल घेतलेल्या व्यक्तीचे नाव / कुरिअर')}
                </label>
                <input
                  type="text"
                  value={handoverPerson}
                  onChange={(e) => setHandoverPerson(e.target.value)}
                  placeholder={tx('e.g. Delhivery Pickup Boy / Rahul', 'उदा. डिलिव्हरी पिकअप बॉय / राहुल')}
                  className="w-full border border-border-warm rounded-xl px-3 py-2 text-xs sm:text-sm bg-white focus:outline-none focus:border-gold"
                />
              </div>

              {/* Handover Date & Time */}
              <div>
                <label className="block text-xs font-bold text-charcoal mb-1">
                  {tx('Handover Date & Time (Shipped At)', 'कुरिअरकडे दिल्याची तारीख व वेळ')}
                </label>
                <input
                  type="datetime-local"
                  value={handoverTime}
                  onChange={(e) => setHandoverTime(e.target.value)}
                  className="w-full border border-border-warm rounded-xl px-3 py-2 text-xs sm:text-sm bg-white focus:outline-none focus:border-gold font-mono"
                />
              </div>
            </div>

            {/* Sticky Footer */}
            <div className="flex items-center justify-end gap-2.5 p-4 sm:p-5 border-t border-border-warm shrink-0 bg-ivory/30">
              <button
                type="button"
                onClick={() => setHandoverModalOpen(false)}
                className="px-4 py-2 rounded-xl text-xs font-semibold text-charcoal-light hover:text-charcoal hover:bg-ivory border border-border-warm transition-colors cursor-pointer"
              >
                {tx('Cancel', 'रद्द करा')}
              </button>
              <button
                type="button"
                disabled={handoverBusy}
                onClick={handleConfirmHandover}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold transition-all shadow-sm disabled:opacity-50 cursor-pointer"
              >
                {handoverBusy ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Truck className="w-3.5 h-3.5" />
                )}
                <span>{tx('Confirm & Log Handover', 'हँडओव्हर नोंद पूर्ण करा')}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Full Size Photo Viewer Modal */}
      {viewingPhotoUrl && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="relative max-w-2xl max-h-[85vh] bg-white rounded-2xl overflow-hidden shadow-2xl p-2">
            <button
              onClick={() => setViewingPhotoUrl(null)}
              className="absolute top-4 right-4 z-10 p-2 rounded-full bg-black/70 text-white hover:bg-black"
            >
              <X className="w-5 h-5" />
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={viewingPhotoUrl}
              alt="Docket photo"
              className="max-h-[80vh] w-auto mx-auto object-contain rounded-xl"
            />
          </div>
        </div>
      )}

      {/* Footer Navigation */}
      <div className="text-center pt-2">
        <Link
          href="/admin/shipping-printer"
          className="inline-flex items-center gap-2 text-sm font-semibold text-gold hover:underline"
        >
          <Printer className="w-4 h-4" />
          {tx('Go to Address Print + QR', 'पत्ता प्रिंट + QR कडे जा')}
        </Link>
      </div>
    </div>
  );
}
