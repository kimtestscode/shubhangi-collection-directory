'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownUp,
  CalendarDays,
  Check,
  CheckCircle2,
  ClipboardList,
  Loader2,
  Printer,
  QrCode,
  RefreshCw,
  ScanLine,
  Search,
  X,
} from 'lucide-react';
import {
  ShippingEntry,
  formatShippedAt,
  normalizeOrderNumber,
  parseDelayRemark,
} from '@/lib/shipping';

function getTodayDateStr(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function playBeep(freq = 880, ms = 110) {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.frequency.value = freq;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    setTimeout(() => {
      osc.stop();
      ctx.close().catch(() => {});
    }, ms);
  } catch {
    // ignore audio restrictions
  }
}

const QUICK_REMARK_PRESETS = [
  'Held by customer',
  'Address issue',
  'Phone not reachable',
  'Waiting stock',
  'Rescheduled pickup',
];

export default function OrderRegisterPage() {
  const [entries, setEntries] = useState<ShippingEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [canBackdate, setCanBackdate] = useState(false);

  // Top Pickup Scan State
  const [scanInput, setScanInput] = useState('');
  const [pickupDate, setPickupDate] = useState(getTodayDateStr);
  const [handedTo, setHandedTo] = useState('Shiprocket Pickup');
  const [scanning, setScanning] = useState(false);
  const [scanBanner, setScanBanner] = useState<{
    type: 'success' | 'warn' | 'error';
    text: string;
  } | null>(null);

  // Camera QR Scanner
  const [cameraOpen, setCameraOpen] = useState(false);
  const qrRegionId = 'order-register-qr-reader';
  const qrScannerRef = useRef<any>(null);

  // Search, Filter & Series Sort
  const [search, setSearch] = useState('');
  const [filterTab, setFilterTab] = useState<'all' | 'pending' | 'picked_up' | 'remarks'>('all');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');

  // Inline Remark Editing State
  const [editingId, setEditingId] = useState<string | null>(null);
  const [remarkDraft, setRemarkDraft] = useState('');
  const [savingId, setSavingId] = useState<string | null>(null);

  const loadEntries = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/shipping', { cache: 'no-store' });
      if (res.ok) {
        const data = await res.json();
        setEntries(Array.isArray(data) ? data : []);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadEntries();
    fetch('/api/admin/me')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.user) {
          const allowed =
            data.user.role === 'super_admin' ||
            Boolean(data.user.permissions?.backdate_pickup) ||
            Boolean(data.user.permissions?.matrix?.backdate_pickup?.view);
          setCanBackdate(allowed);
        }
      })
      .catch(() => {});
  }, []);

  // Camera QR Scanner lifecycle
  useEffect(() => {
    if (!cameraOpen) return;
    let active = true;
    let scanner: any = null;

    (async () => {
      try {
        const { Html5Qrcode } = await import('html5-qrcode');
        if (!active) return;
        scanner = new Html5Qrcode(qrRegionId);
        qrScannerRef.current = scanner;
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 230, height: 230 } },
          (decodedText: string) => {
            const ord = normalizeOrderNumber(decodedText);
            if (ord) {
              registerPickupScan(ord);
            }
          },
          () => {}
        );
      } catch (err: any) {
        setScanBanner({
          type: 'error',
          text: err?.message || 'Unable to start camera scanner.',
        });
        setCameraOpen(false);
      }
    })();

    return () => {
      active = false;
      if (scanner) {
        scanner.stop().catch(() => {}).finally(() => {
          scanner.clear().catch(() => {});
        });
      }
    };
  }, [cameraOpen]);

  const registerPickupScan = async (rawCode: string) => {
    const orderNumber = normalizeOrderNumber(rawCode);
    if (!orderNumber) return;

    setScanning(true);
    try {
      const today = getTodayDateStr();
      const shippedIso =
        pickupDate === today ? new Date().toISOString() : `${pickupDate}T12:00:00.000Z`;

      const res = await fetch('/api/shipping', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          order_number: orderNumber,
          shipped_at: shippedIso,
          handed_to: handedTo.trim() || 'Shiprocket Pickup',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to record pickup');

      if (data.entry) {
        setEntries((prev) => {
          const exists = prev.some((x) => x.id === data.entry.id);
          return exists
            ? prev.map((x) => (x.id === data.entry.id ? data.entry : x))
            : [data.entry, ...prev];
        });
      } else {
        await loadEntries();
      }

      if (data.status === 'already_picked_up') {
        playBeep(520, 120);
        setScanBanner({
          type: 'warn',
          text: `Order #${orderNumber} already has pickup recorded (${formatShippedAt(
            data.entry?.shipped_at
          )}).`,
        });
      } else {
        playBeep(980, 100);
        setScanBanner({
          type: 'success',
          text: `✓ Order #${orderNumber} pickup logged for ${pickupDate} (${
            handedTo.trim() || 'Shiprocket Pickup'
          }).`,
        });
      }
      setScanInput('');
    } catch (err: any) {
      playBeep(300, 180);
      setScanBanner({
        type: 'error',
        text: err.message || 'Scan failed',
      });
    } finally {
      setScanning(false);
    }
  };

  const handleSaveRemark = async (entry: ShippingEntry, nextRemark: string) => {
    setSavingId(entry.id);
    try {
      const res = await fetch(`/api/shipping/${entry.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ delay_remark: nextRemark }),
      });
      const updated = await res.json();
      if (!res.ok) throw new Error(updated.error || 'Failed to save remark');
      setEntries((prev) => prev.map((x) => (x.id === updated.id ? updated : x)));
      setEditingId(null);
      setRemarkDraft('');
      playBeep(880, 70);
    } catch (err: any) {
      alert(err.message || 'Failed to save remark');
    } finally {
      setSavingId(null);
    }
  };

  // Filtered + Numerically Series-Sorted Entries
  const displayedEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    const multiTokens = q
      .split(/[\s,;\n]+/)
      .map((t) => t.replace(/^#/, '').trim())
      .filter((t) => /^\d{3,}$/.test(t));
    const isMultiOrderSearch = multiTokens.length > 1;

    const filtered = entries.filter((e) => {
      const remark = parseDelayRemark(e.notes);
      const hasPickup = Boolean(e.shipped_at || e.status !== 'pending');

      if (filterTab === 'pending' && hasPickup) return false;
      if (filterTab === 'picked_up' && !hasPickup) return false;
      if (filterTab === 'remarks' && !remark) return false;

      if (!q) return true;

      if (isMultiOrderSearch) {
        return multiTokens.includes(e.order_number.trim());
      }

      return (
        e.order_number.toLowerCase().includes(q.replace(/^#/, '')) ||
        (e.customer_name || '').toLowerCase().includes(q) ||
        (e.customer_mobile || '').includes(q) ||
        remark.toLowerCase().includes(q)
      );
    });

    // Sort numerically by Order Number series
    return [...filtered].sort((a, b) => {
      const numA = parseInt(a.order_number.replace(/\D/g, ''), 10) || 0;
      const numB = parseInt(b.order_number.replace(/\D/g, ''), 10) || 0;
      if (numA !== numB) {
        return sortOrder === 'asc' ? numA - numB : numB - numA;
      }
      return sortOrder === 'asc'
        ? a.order_number.localeCompare(b.order_number)
        : b.order_number.localeCompare(a.order_number);
    });
  }, [entries, search, filterTab, sortOrder]);

  const counts = useMemo(() => {
    let pending = 0;
    let pickedUp = 0;
    let withRemarks = 0;
    for (const e of entries) {
      if (e.shipped_at || e.status !== 'pending') pickedUp++;
      else pending++;
      if (parseDelayRemark(e.notes)) withRemarks++;
    }
    return { total: entries.length, pending, pickedUp, withRemarks };
  }, [entries]);

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
        <div>
          <h1 className="font-serif text-2xl font-bold text-charcoal flex items-center gap-2">
            <ClipboardList className="w-6 h-6 text-gold" />
            Order Register (Series Sheet)
          </h1>
          <p className="text-xs sm:text-sm text-charcoal-light mt-0.5">
            Synced with Shipping Master — scan Shiprocket pickups in sequence and record delay/hold remarks.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={loadEntries}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-border-warm bg-white text-xs font-semibold text-charcoal hover:bg-ivory cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-charcoal text-white text-xs font-bold hover:bg-charcoal/90 cursor-pointer"
          >
            <Printer className="w-3.5 h-3.5 text-gold" />
            Print Series Sheet
          </button>
        </div>
      </div>

      {/* Staff Pickup Scan Bar */}
      <div className="bg-white rounded-3xl border border-border-warm p-4 space-y-3 shadow-2xs print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-gold flex items-center gap-1.5">
            <ScanLine className="w-4 h-4" />
            Scan Order # for Shiprocket Pickup Handover
          </span>

          <button
            type="button"
            onClick={() => setCameraOpen((v) => !v)}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold border cursor-pointer ${
              cameraOpen
                ? 'bg-red-50 border-red-300 text-red-700'
                : 'bg-gold/15 border-gold/40 text-charcoal hover:bg-gold/25'
            }`}
          >
            <QrCode className="w-3.5 h-3.5" />
            {cameraOpen ? 'Close Camera' : 'Camera QR Scan'}
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (scanInput.trim()) registerPickupScan(scanInput);
          }}
          className="grid grid-cols-1 sm:grid-cols-12 gap-2.5"
        >
          <div className="sm:col-span-5">
            <input
              type="text"
              value={scanInput}
              onChange={(e) => setScanInput(e.target.value)}
              placeholder="Scan barcode/QR or type Order # (e.g. 15120)"
              className="w-full px-3.5 py-2.5 text-sm font-mono font-bold rounded-xl border border-gold/50 bg-ivory/30 focus:outline-none focus:ring-2 focus:ring-gold/30"
            />
          </div>

          <div className="sm:col-span-3 relative">
            <CalendarDays className="w-4 h-4 text-charcoal-light absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="date"
              value={pickupDate}
              disabled={!canBackdate}
              onChange={(e) => setPickupDate(e.target.value)}
              className="w-full pl-9 pr-3 py-2.5 text-xs sm:text-sm rounded-xl border border-border-warm bg-white disabled:bg-ivory/60"
            />
          </div>

          <div className="sm:col-span-2">
            <input
              type="text"
              value={handedTo}
              onChange={(e) => setHandedTo(e.target.value)}
              placeholder="Handed to"
              className="w-full px-3 py-2.5 text-xs sm:text-sm rounded-xl border border-border-warm bg-white"
            />
          </div>

          <button
            type="submit"
            disabled={scanning || !scanInput.trim()}
            className="sm:col-span-2 py-2.5 px-4 rounded-xl bg-emerald-600 text-white text-xs sm:text-sm font-bold hover:bg-emerald-700 disabled:opacity-40 cursor-pointer flex items-center justify-center gap-1.5"
          >
            {scanning ? <Loader2 className="w-4 h-4 animate-spin" /> : <CheckCircle2 className="w-4 h-4" />}
            Log Pickup
          </button>
        </form>

        {cameraOpen && (
          <div className="max-w-xs mx-auto rounded-2xl overflow-hidden border border-border-warm bg-black">
            <div id={qrRegionId} className="w-full" />
          </div>
        )}

        {scanBanner && (
          <div
            className={`px-3.5 py-2 rounded-xl text-xs font-semibold flex items-center justify-between ${
              scanBanner.type === 'success'
                ? 'bg-emerald-50 border border-emerald-200 text-emerald-900'
                : scanBanner.type === 'warn'
                ? 'bg-amber-50 border border-amber-200 text-amber-900'
                : 'bg-red-50 border border-red-200 text-red-900'
            }`}
          >
            <span>{scanBanner.text}</span>
            <button type="button" onClick={() => setScanBanner(null)} className="cursor-pointer">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
      </div>

      {/* Search, Filter & Series Sort Bar */}
      <div className="bg-white rounded-2xl border border-border-warm p-3 flex flex-wrap items-center justify-between gap-2.5 print:hidden">
        <div className="flex items-center gap-1.5 flex-wrap">
          {(
            [
              { id: 'all', label: `All (${counts.total})` },
              { id: 'pending', label: `Pending Pickup (${counts.pending})` },
              { id: 'picked_up', label: `Picked Up (${counts.pickedUp})` },
              { id: 'remarks', label: `With Remarks (${counts.withRemarks})` },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setFilterTab(t.id)}
              className={`px-3 py-1.5 rounded-xl text-xs font-semibold cursor-pointer ${
                filterTab === t.id
                  ? 'bg-gold text-charcoal font-bold'
                  : 'bg-ivory text-charcoal-light hover:text-charcoal'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-charcoal-light absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search order #, name, remark..."
              className="pl-8 pr-3 py-1.5 text-xs sm:text-sm rounded-xl border border-border-warm bg-ivory/40 focus:outline-none focus:border-gold w-56"
            />
          </div>

          <button
            type="button"
            onClick={() => setSortOrder((s) => (s === 'desc' ? 'asc' : 'desc'))}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-border-warm bg-white text-xs font-semibold text-charcoal hover:bg-ivory cursor-pointer"
          >
            <ArrowDownUp className="w-3.5 h-3.5 text-gold" />
            {sortOrder === 'desc' ? 'Series: High → Low' : 'Series: Low → High'}
          </button>
        </div>
      </div>

      {/* Print Header */}
      <div className="hidden print:block mb-3">
        <h2 className="text-lg font-bold">
          Shubhangi Collection — Order Series Register ({displayedEntries.length} orders)
        </h2>
        <p className="text-xs text-gray-600">Printed: {new Date().toLocaleString()}</p>
      </div>

      {/* 3-Column Digital Series Register Table */}
      <div className="bg-white rounded-3xl border border-border-warm overflow-hidden shadow-2xs print:rounded-none print:border-gray-400">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-ivory border-b border-border-warm text-[11px] uppercase tracking-wider text-charcoal-light print:bg-gray-100">
                <th className="py-3 px-4 font-bold w-56">1. Order No. (Series)</th>
                <th className="py-3 px-4 font-bold w-56">2. Pickup Date</th>
                <th className="py-3 px-4 font-bold">3. Delay / Hold Remark</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-warm/60 text-sm">
              {loading ? (
                <tr>
                  <td colSpan={3} className="py-12 text-center text-charcoal-light">
                    <Loader2 className="w-5 h-5 animate-spin mx-auto mb-1 text-gold" />
                    <span className="text-xs">Loading order register…</span>
                  </td>
                </tr>
              ) : displayedEntries.length === 0 ? (
                <tr>
                  <td colSpan={3} className="py-10 text-center text-xs text-charcoal-light">
                    No orders match your search/filter.
                  </td>
                </tr>
              ) : (
                displayedEntries.map((entry) => {
                  const remark = parseDelayRemark(entry.notes);
                  const isEditing = editingId === entry.id;
                  const isSaving = savingId === entry.id;

                  return (
                    <tr key={entry.id} className="hover:bg-ivory/40 align-top">
                      {/* Column 1: Order Number + Customer Context */}
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-mono font-extrabold text-sm text-charcoal">
                            #{entry.order_number}
                          </span>
                          <span
                            className={`text-[10px] font-bold uppercase px-1.5 py-0.5 rounded print:hidden ${
                              entry.status === 'delivered'
                                ? 'bg-emerald-100 text-emerald-800'
                                : entry.shipped_at || entry.status !== 'pending'
                                ? 'bg-sky-100 text-sky-800'
                                : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {entry.status.replace(/_/g, ' ')}
                          </span>
                        </div>
                        {(entry.customer_name || entry.customer_city) && (
                          <div className="text-[11px] text-charcoal-light mt-0.5 truncate max-w-[210px]">
                            {[entry.customer_name, entry.customer_city].filter(Boolean).join(' • ')}
                          </div>
                        )}
                      </td>

                      {/* Column 2: Pickup Date */}
                      <td className="py-3 px-4">
                        {entry.shipped_at ? (
                          <div>
                            <div className="text-xs font-semibold text-charcoal">
                              {formatShippedAt(entry.shipped_at)}
                            </div>
                            {entry.handed_to && (
                              <div className="text-[11px] text-charcoal-light mt-0.5">
                                {entry.handed_to}
                              </div>
                            )}
                          </div>
                        ) : (
                          <div className="flex items-center gap-2">
                            <span className="text-xs text-charcoal-light/70 italic">Not picked up</span>
                            <button
                              type="button"
                              onClick={() => registerPickupScan(entry.order_number)}
                              className="px-2 py-0.5 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-bold hover:bg-emerald-100 cursor-pointer print:hidden"
                            >
                              Mark Today
                            </button>
                          </div>
                        )}
                      </td>

                      {/* Column 3: Delay / Hold Remark */}
                      <td className="py-3 px-4">
                        {isEditing ? (
                          <div className="space-y-2 print:hidden">
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                autoFocus
                                value={remarkDraft}
                                onChange={(e) => setRemarkDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') handleSaveRemark(entry, remarkDraft);
                                  if (e.key === 'Escape') {
                                    setEditingId(null);
                                    setRemarkDraft('');
                                  }
                                }}
                                placeholder="Reason for delay / hold..."
                                className="flex-1 px-3 py-1.5 text-xs rounded-xl border border-gold bg-white focus:outline-none"
                              />
                              <button
                                type="button"
                                disabled={isSaving}
                                onClick={() => handleSaveRemark(entry, remarkDraft)}
                                className="px-3 py-1.5 rounded-xl bg-gold text-charcoal text-xs font-bold hover:bg-gold/90 cursor-pointer inline-flex items-center gap-1"
                              >
                                {isSaving ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Check className="w-3.5 h-3.5" />
                                )}
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(null);
                                  setRemarkDraft('');
                                }}
                                className="p-1.5 rounded-xl border border-border-warm text-charcoal-light hover:text-charcoal cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <div className="flex flex-wrap gap-1">
                              {QUICK_REMARK_PRESETS.map((preset) => (
                                <button
                                  key={preset}
                                  type="button"
                                  onClick={() => setRemarkDraft(preset)}
                                  className="px-2 py-0.5 rounded-lg bg-ivory border border-border-warm text-[10px] font-medium text-charcoal hover:bg-gold/10 cursor-pointer"
                                >
                                  {preset}
                                </button>
                              ))}
                            </div>
                          </div>
                        ) : (
                          <div
                            onClick={() => {
                              setEditingId(entry.id);
                              setRemarkDraft(remark);
                            }}
                            className="group flex items-center justify-between gap-2 cursor-pointer rounded-xl px-2.5 py-1.5 -mx-2.5 hover:bg-ivory border border-transparent hover:border-border-warm transition-colors"
                          >
                            {remark ? (
                              <span className="text-xs font-medium text-amber-900 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg">
                                {remark}
                              </span>
                            ) : (
                              <span className="text-xs text-charcoal-light/50 italic print:hidden">
                                + Add delay / hold remark
                              </span>
                            )}
                            <span className="text-[11px] font-semibold text-gold opacity-0 group-hover:opacity-100 print:hidden">
                              Edit
                            </span>
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
