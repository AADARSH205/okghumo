import { useCallback, useEffect, useState } from 'react';
import { Calendar, Edit3, Eye, Phone, Search, Users, XCircle } from 'lucide-react';
import { api, type SlotItem } from '../../api';
import type { Lang } from '../../i18n/commandCenterI18n';
import { WhatsAppIcon } from '../WhatsAppFloat';
import { buildWhatsAppUrl } from '../../utils/whatsapp';
import StatusBadge, { type StatusTone } from './StatusBadge';
import ConfirmActionModal from './ConfirmActionModal';

interface BookingsViewProps {
  token: string;
  lang: Lang;
  slots: SlotItem[];
  onChanged: () => void;
  onNotify: (msg: string, isError?: boolean) => void;
}

type BookingRow = Awaited<ReturnType<typeof api.listBookings>>['bookings'][number];
type HoldRow = Awaited<ReturnType<typeof api.listBookings>>['active_holds'][number];

export default function BookingsView({
  token,
  lang,
  slots,
  onChanged,
  onNotify,
}: BookingsViewProps) {
  const [query, setQuery] = useState('');
  const [slotFilter, setSlotFilter] = useState('');
  const [bookings, setBookings] = useState<BookingRow[]>([]);
  const [holds, setHolds] = useState<HoldRow[]>([]);
  const [loading, setLoading] = useState(false);

  const [detailItem, setDetailItem] = useState<BookingRow | HoldRow | null>(null);
  const [modifyTarget, setModifyTarget] = useState<BookingRow | null>(null);
  const [modifySeats, setModifySeats] = useState(1);
  const [cancelTarget, setCancelTarget] = useState<BookingRow | null>(null);
  const [busy, setBusy] = useState(false);

  const loadBookings = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listBookings(token, {
        q: query.trim() || undefined,
        slot_id: slotFilter || undefined,
      });
      setBookings(res.bookings);
      setHolds(res.active_holds);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Could not load bookings', true);
    } finally {
      setLoading(false);
    }
  }, [token, query, slotFilter, onNotify]);

  useEffect(() => {
    const t = setTimeout(loadBookings, 150);
    return () => clearTimeout(t);
  }, [loadBookings]);

  const handleModifySave = async () => {
    if (!modifyTarget) return;
    setBusy(true);
    try {
      await api.modifyBooking(token, modifyTarget.id, modifySeats);
      onNotify(
        lang === 'hi'
          ? `बुकिंग ${modifyTarget.id} अपडेट हो गई (${modifySeats} मेहमान)।`
          : `Booking ${modifyTarget.id} updated to ${modifySeats} guests.`
      );
      setModifyTarget(null);
      await loadBookings();
      onChanged();
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Unable to modify booking', true);
    } finally {
      setBusy(false);
    }
  };

  const handleCancelConfirm = async () => {
    if (!cancelTarget) return;
    setBusy(true);
    try {
      await api.cancelBooking(token, cancelTarget.id, 'Cancelled by operator', true);
      onNotify(
        lang === 'hi'
          ? `बुकिंग ${cancelTarget.id} रद्द की गई और सीटें वापस खोल दी गईं।`
          : `Booking ${cancelTarget.id} cancelled and seats released.`
      );
      setCancelTarget(null);
      await loadBookings();
      onChanged();
    } catch (e) {
      onNotify(e instanceof Error ? e.message : 'Unable to cancel booking', true);
    } finally {
      setBusy(false);
    }
  };

  const renderStatusBadge = (st: string) => {
    const u = st.toUpperCase();
    const tone: StatusTone =
      u === 'CONFIRMED' || u === 'RESCHEDULED'
        ? 'green'
        : u === 'ACTIVE'
        ? 'yellow'
        : u === 'CANCELLED'
        ? 'red'
        : 'grey';
    return <StatusBadge tone={tone} label={u} />;
  };

  return (
    <div className="space-y-6" data-testid="cc-bookings-view">
      {/* Search & Filter Bar */}
      <div className="bg-white rounded-2xl border border-[#e2e6ea] p-5 space-y-4">
        <div>
          <h1 className="text-[24px] font-bold text-[#1a1d21]">
            {lang === 'hi' ? 'आज की बुकिंग और होल्ड' : 'Bookings & Temporary Holds'}
          </h1>
          <p className="text-[16px] text-[#5c6470]">
            {lang === 'hi'
              ? 'ग्राहक के नाम या फोन नंबर से खोजें, सीटें बदलें या बुकिंग देखें।'
              : 'Search by customer name or phone, check remaining seats, or update a booking.'}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          <div className="md:col-span-2 relative">
            <Search className="w-5 h-5 text-[#5c6470] absolute left-3.5 top-1/2 -translate-y-1/2" aria-hidden="true" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={lang === 'hi' ? 'नाम या फोन नंबर लिखें...' : 'Search by customer name or phone...'}
              className="w-full pl-11 pr-4 py-3 rounded-xl border border-[#d0d7de] text-[16px] bg-white"
              data-testid="cc-bookings-search"
            />
          </div>

          <select
            value={slotFilter}
            onChange={(e) => setSlotFilter(e.target.value)}
            aria-label="Filter by activity and time"
            className="w-full px-4 py-3 rounded-xl border border-[#d0d7de] text-[16px] bg-white"
          >
            <option value="">{lang === 'hi' ? 'सभी समय और ट्रिप्स' : 'All Activities & Times'}</option>
            {slots.map((s) => (
              <option key={s.slot_id} value={s.slot_id}>
                {s.label} — {s.activity_name || s.activity_id} ({s.available} left)
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Confirmed & Rescheduled Bookings */}
      <section className="space-y-3">
        <h2 className="text-[20px] font-bold text-[#1a1d21]">
          {lang === 'hi' ? `बुकिंग (${bookings.length})` : `Bookings (${bookings.length})`}
        </h2>

        {loading && bookings.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#e2e6ea] p-6 text-[16px] text-[#5c6470]">
            Loading bookings...
          </div>
        ) : bookings.length === 0 ? (
          <div className="bg-white rounded-2xl border border-[#e2e6ea] p-6 text-[16px] text-[#5c6470]">
            {lang === 'hi' ? 'कोई बुकिंग नहीं मिली।' : 'No matching bookings found.'}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {bookings.map((b) => (
              <div key={b.id} className="bg-white rounded-2xl border border-[#e2e6ea] p-5 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-[19px] font-bold text-[#1a1d21]">{b.customer_name}</div>
                    <div className="text-[16px] text-[#495057]">{b.customer_phone}</div>
                  </div>
                  {renderStatusBadge(b.status)}
                </div>

                <div className="grid grid-cols-2 gap-2 text-[16px] text-[#495057] bg-[#f8f9fa] rounded-xl p-3.5">
                  <div className="col-span-2 font-semibold text-[#1a1d21]">{b.activity_name}</div>
                  <div className="flex items-center gap-1.5">
                    <Calendar className="w-4 h-4 text-[#14643a]" aria-hidden="true" />
                    <span>{b.slot_label}</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-[#14643a]" aria-hidden="true" />
                    <span>{b.seats} guests · ₹{Number(b.total_price || 0).toLocaleString('en-IN')}</span>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setDetailItem(b)}
                    className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#d0d7de] bg-white hover:bg-[#f1f3f5] text-[15px] font-semibold cursor-pointer"
                  >
                    <Eye className="w-4 h-4" aria-hidden="true" />
                    <span>{lang === 'hi' ? 'विवरण देखें' : 'View Details'}</span>
                  </button>

                  {!b.do_not_call && b.customer_phone && (
                    <a
                      href={`tel:${b.customer_phone}`}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#14643a] hover:bg-[#0f4f2d] text-white text-[15px] font-semibold"
                    >
                      <Phone className="w-4 h-4" aria-hidden="true" />
                      <span>{lang === 'hi' ? 'कॉल करें' : 'Call Customer'}</span>
                    </a>
                  )}

                  {!b.do_not_whatsapp && b.customer_phone && (
                    <a
                      href={buildWhatsAppUrl(`Namaste ${b.customer_name}, regarding your booking ${b.id} (${b.slot_label}).`, b.customer_phone)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#b7e2c8] bg-[#e8f6ee] text-[#14643a] text-[15px] font-semibold"
                    >
                      <WhatsAppIcon className="w-4 h-4" />
                      <span>WhatsApp</span>
                    </a>
                  )}

                  {b.status !== 'CANCELLED' && (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          setModifyTarget(b);
                          setModifySeats(b.seats);
                        }}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#d0d7de] bg-white hover:bg-[#f1f3f5] text-[15px] font-semibold cursor-pointer"
                      >
                        <Edit3 className="w-4 h-4" aria-hidden="true" />
                        <span>{lang === 'hi' ? 'बदलें' : 'Modify Booking'}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setCancelTarget(b)}
                        className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border border-[#f5beba] bg-[#fdeceb] text-[#a61d14] text-[15px] font-semibold cursor-pointer"
                      >
                        <XCircle className="w-4 h-4" aria-hidden="true" />
                        <span>{lang === 'hi' ? 'रद्द करें' : 'Cancel Booking'}</span>
                      </button>
                    </>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Active Temporary Holds */}
      {holds.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-[20px] font-bold text-[#1a1d21]">
            {lang === 'hi' ? `अस्थायी होल्ड (${holds.length})` : `Temporary Seat Holds (${holds.length})`}
          </h2>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {holds.map((h) => (
              <div key={h.id} className="bg-white rounded-2xl border border-[#f4d786] p-5 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[18px] font-bold text-[#1a1d21]">{h.customer_name}</div>
                    <div className="text-[15px] text-[#495057]">{h.customer_phone}</div>
                  </div>
                  <StatusBadge tone="yellow" label="15-MIN HOLD" />
                </div>
                <div className="text-[16px] text-[#495057]">
                  <strong>{h.activity_name}</strong> · {h.slot_label} · {h.seats} guests
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Details Modal */}
      {detailItem && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl border border-[#e2e6ea] max-w-md w-full p-6 space-y-4">
            <h3 className="text-[21px] font-bold text-[#1a1d21]">Booking Details — {detailItem.id}</h3>
            <div className="space-y-2 text-[16px] text-[#495057]">
              <div><strong>Guest:</strong> {detailItem.customer_name} ({detailItem.customer_phone})</div>
              <div><strong>Activity:</strong> {detailItem.activity_name}</div>
              <div><strong>Batch:</strong> {detailItem.slot_label}</div>
              <div><strong>Seats:</strong> {detailItem.seats}</div>
              <div><strong>Total:</strong> ₹{Number(detailItem.total_price || 0).toLocaleString('en-IN')}</div>
              <div><strong>Status:</strong> {detailItem.status}</div>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setDetailItem(null)}
                className="px-5 py-2.5 rounded-xl bg-[#14643a] text-white text-[16px] font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modify Group Size Modal */}
      {modifyTarget && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-center justify-center p-4" role="dialog" aria-modal="true">
          <div className="bg-white rounded-2xl border border-[#e2e6ea] max-w-md w-full p-6 space-y-4">
            <h3 className="text-[21px] font-bold text-[#1a1d21]">Modify Booking — {modifyTarget.customer_name}</h3>
            <p className="text-[16px] text-[#495057]">
              {modifyTarget.activity_name} ({modifyTarget.slot_label})
            </p>
            <label className="block space-y-1.5">
              <span className="text-[16px] font-semibold text-[#1a1d21]">Number of Participants</span>
              <input
                type="number"
                min={1}
                max={30}
                value={modifySeats}
                onChange={(e) => setModifySeats(Math.max(1, Number(e.target.value)))}
                className="w-full px-4 py-3 rounded-xl border border-[#d0d7de] text-[18px] font-bold"
              />
            </label>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={() => setModifyTarget(null)}
                disabled={busy}
                className="px-5 py-2.5 rounded-xl border border-[#d0d7de] text-[16px] font-semibold cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleModifySave}
                disabled={busy}
                className="px-5 py-2.5 rounded-xl bg-[#14643a] text-white text-[16px] font-semibold cursor-pointer"
              >
                {busy ? 'Saving...' : 'Save Changes'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Explicit Cancel Confirmation Modal (PRD § 7) */}
      <ConfirmActionModal
        open={Boolean(cancelTarget)}
        title="Confirm Booking Cancellation"
        description={
          cancelTarget
            ? `Are you sure you want to cancel ${cancelTarget.customer_name}'s booking (${cancelTarget.seats} seats on ${cancelTarget.slot_label})? This will release the seats immediately.`
            : ''
        }
        confirmLabel="Yes, Cancel Booking"
        busy={busy}
        onConfirm={handleCancelConfirm}
        onCancel={() => setCancelTarget(null)}
      />
    </div>
  );
}
