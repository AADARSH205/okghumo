import '@testing-library/jest-dom/vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import CommandCenter from '../components/CommandCenter';
import { UniversalSlideOverDrawer } from '../components/CommandCenterModules';
import { api, ApiError } from '../api';

const mockDashboardState = {
  operator: {
    operator_id: 'OP_GANGA_RAPIDS',
    name: 'Ganga Rapids Adventure Co.',
    hub_city: 'Rishikesh',
    river_status: 'OPEN',
  },
  metrics: {
    total_enquiries: 20,
    needs_owner_call: 2,
    auto_handled: 5,
    safety_blocked: 1,
    active_holds: 1,
    confirmed_bookings: 9,
    seats_filled_pct: 57.3,
  },
  slots: [
    {
      slot_id: 'SLOT_RAFT_1500',
      activity_id: 'ACT_RAFTING_16KM',
      label: 'Sat 03:00 PM — 16km Rafting',
      day_label: 'Saturday',
      capacity: 12,
      confirmed_seats: 5,
      held_seats: 0,
      available: 0,
      price_per_person: 1000,
      status: 'CANCELLED_WEATHER',
    },
    {
      slot_id: 'SLOT_RAFT_1630',
      activity_id: 'ACT_RAFTING_16KM',
      label: 'Sat 04:30 PM — 16km Rafting',
      day_label: 'Saturday',
      capacity: 12,
      confirmed_seats: 6,
      held_seats: 0,
      available: 6,
      price_per_person: 1000,
      status: 'OPEN',
    },
    {
      slot_id: 'SLOT_RAFT_SUN_0900',
      activity_id: 'ACT_RAFTING_16KM',
      label: 'Sun 09:00 AM — 16km Rafting',
      day_label: 'Sunday',
      capacity: 12,
      confirmed_seats: 8,
      held_seats: 0,
      available: 4,
      price_per_person: 1000,
      status: 'OPEN',
    },
  ],
  triage_items: [],
  knowledge_gaps: [
    {
      gap_id: 'GAP_REJ_1',
      question: 'Do you allow drones?',
      status: 'REJECTED',
      draft_answer: 'Should not show as approved',
      created_at: new Date().toISOString(),
    },
  ],
  approved_faqs: [
    {
      faq_id: 'FAQ_1',
      question: 'Is swimming required?',
      answer: 'No, life jackets and guides are included.',
    },
  ],
  claim_evidence: [],
  all_bookings: [
    {
      booking_id: 'BK_1630_BASE',
      lead_id: 'LEAD_PRIYA',
      slot_id: 'SLOT_RAFT_1630',
      slot_label: 'Sat 04:30 PM — 16km Rafting',
      day_label: 'Saturday',
      activity_id: 'ACT_RAFTING_16KM',
      seats: 6,
      total_price: 6000,
      status: 'CONFIRMED',
      customer_name: 'Priya Nair',
      customer_phone: '+919800000102',
    },
  ],
};

describe('Owner Console', () => {
  beforeEach(() => {
    sessionStorage.clear();
    vi.restoreAllMocks();
  });

  it('shows collapsible demo tools, plain-English tab helpers, dynamic rescue slot selector, and accurate rejected gap state', async () => {
    sessionStorage.setItem('okghumo_owner_token', 'test-jwt-token');
    vi.spyOn(api, 'dashboardState').mockResolvedValue(mockDashboardState as never);
    vi.spyOn(api, 'adminListChats').mockResolvedValue({ chats: [] } as never);
    vi.spyOn(api, 'getPromiseBoard').mockResolvedValue({
      summary: {
        promises_created: 1,
        pending_callbacks: 0,
        active_group_size_holds: 0,
        unresolved_safety_questions: 0,
        safety_alarms_count: 0,
        estimated_revenue_at_risk_inr: 0,
      },
      pending_callbacks: [],
      group_size_holds: [],
      safety_alarms: [],
      promises: [],
      verified_rules: [],
      revenue: {
        pending_deposits_inr: 0,
        cancelled_revenue_at_risk_inr: 0,
        active_hold_revenue_inr: 0,
        recovered_revenue_inr: 0,
        confirmed_collected_inr: 0,
        estimated_revenue_at_risk_inr: 0,
      },
    } as never);
    vi.spyOn(api, 'getRescueLedger').mockResolvedValue({
      metrics: {
        cancelled_slot_id: 'SLOT_RAFT_1500',
        total_affected_bookings: 1,
        total_affected_guests: 5,
        whatsapp_sent_count: 1,
        rebooked_count: 0,
        callback_requested_count: 1,
        pending_cases_count: 1,
        recovered_revenue_inr: 0,
        remaining_revenue_at_risk_inr: 5000,
      },
      cases: [
        {
          rescue_id: 'RES_1',
          booking_id: 'BK_1500_ANANYA',
          customer_name: 'Ananya Roy',
          customer_phone: '+919800000101',
          masked_phone: '+91••••0101',
          seats: 5,
          revenue_inr: 5000,
          source_slot_id: 'SLOT_RAFT_1500',
          source_slot_label: 'Sat 03:00 PM',
          status: 'CALLBACK_REQUESTED',
          whatsapp_status: 'SENT',
          pass_token: 'tok_ananya',
          do_not_call: false,
        },
      ],
    } as never);
    vi.spyOn(api, 'getRiverRoster').mockResolvedValue({ participants: [] } as never);

    render(<CommandCenter />);

    expect(await screen.findByTestId('tab-helper-banner')).toHaveTextContent('Business Command Overview');
    expect(screen.getByTestId('smart-alerts-panel')).toHaveTextContent(/What Needs Your Attention\?/i);
    expect(screen.getByTestId('oki-performance-overview')).toHaveTextContent(/Oki — Your AI Travel Companion · Performance/i);
    expect(screen.queryByTestId('demo-tools-bar')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Demo & Test Tools/i }));
    expect(screen.getByTestId('demo-tools-bar')).toBeInTheDocument();

    // Clickable trip card opens slide-over Trip Control Drawer
    fireEvent.click(screen.getByTestId('overview-trip-SLOT_RAFT_1630'));
    expect(await screen.findByTestId('slide-over-drawer')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Close panel/i }));

    // Command Search finds booking BK_1630_BASE
    const searchInput = screen.getByLabelText(/Command search across bookings/i);
    fireEvent.change(searchInput, { target: { value: 'BK_1630' } });
    expect(await screen.findByTestId('command-search-results')).toHaveTextContent('Priya Nair');
    fireEvent.click(screen.getByRole('button', { name: /Clear search/i }));

    // Interactive KPI card opens Central Bookings Directory
    fireEvent.click(screen.getByRole('button', { name: /Confirmed Bookings/i }));
    expect(await screen.findByTestId('bookings-directory-tab')).toHaveTextContent('BK_1630_BASE');

    fireEvent.click(screen.getByRole('tab', { name: /^Operations/i }));
    fireEvent.click(await screen.findByRole('tab', { name: /Cancelled Trips & Rescue/i }));
    const select = await screen.findByLabelText(/Choose new trip for Ananya Roy/i);
    expect((select as HTMLSelectElement).value).toBe('SLOT_RAFT_1630');

    fireEvent.click(screen.getByRole('tab', { name: /^AI Management/i }));
    fireEvent.click(await screen.findByRole('tab', { name: /Teach AI Answers/i }));
    expect(await screen.findByText(/Rejected — not saved as an AI rule\./i)).toBeInTheDocument();
    expect(screen.getByText(/Saved FAQ Answers \(1\)/i)).toBeInTheDocument();
  });

  it('renders Growth & Profit analytics tab with scorecard, insights, and expense ledger', async () => {
    sessionStorage.setItem('okghumo_owner_token', 'test-jwt-token');
    vi.spyOn(api, 'dashboardState').mockResolvedValue(mockDashboardState as never);
    vi.spyOn(api, 'adminListChats').mockResolvedValue({ chats: [] } as never);
    vi.spyOn(api, 'getPromiseBoard').mockResolvedValue({
      summary: {
        promises_created: 0,
        pending_callbacks: 0,
        active_group_size_holds: 0,
        unresolved_safety_questions: 0,
        safety_alarms_count: 0,
        estimated_revenue_at_risk_inr: 0,
      },
      pending_callbacks: [],
      group_size_holds: [],
      safety_alarms: [],
      promises: [],
      verified_rules: [],
      revenue: {
        pending_deposits_inr: 0,
        cancelled_revenue_at_risk_inr: 0,
        active_hold_revenue_inr: 0,
        recovered_revenue_inr: 0,
        confirmed_collected_inr: 6000,
        estimated_revenue_at_risk_inr: 0,
      },
    } as never);
    vi.spyOn(api, 'getRescueLedger').mockResolvedValue({
      metrics: {
        cancelled_slot_id: 'SLOT_RAFT_1500',
        total_affected_bookings: 0,
        total_affected_guests: 0,
        whatsapp_sent_count: 0,
        rebooked_count: 0,
        callback_requested_count: 0,
        pending_cases_count: 0,
        recovered_revenue_inr: 0,
        remaining_revenue_at_risk_inr: 0,
      },
      cases: [],
    } as never);
    vi.spyOn(api, 'getRiverRoster').mockResolvedValue({ participants: [] } as never);
    vi.spyOn(api, 'analyticsSummary').mockResolvedValue({
      timezone: 'Asia/Kolkata',
      period: { preset: '7d', start_date: '2026-11-30', end_date: '2026-12-06', granularity: 'daily' },
      last_updated: new Date().toISOString(),
      revenue_summary: {
        confirmed_booking_value_inr: 6000,
        previous_period_value_inr: 4000,
        change_pct: 50,
        bookings_count: 1,
        avg_booking_value_inr: 6000,
        recorded_direct_costs_inr: 0,
        cost_coverage_pct: 0,
      },
      revenue_trend: [
        {
          period: '2026-12-06',
          confirmed_booking_value_inr: 6000,
          bookings_count: 1,
          passengers: 6,
          booking_ids: ['BK_1630_BASE'],
        },
      ],
      activity_performance: [
        {
          activity_id: 'ACT_RAFTING_16KM',
          activity_name: '16km Rafting',
          confirmed_booking_value_inr: 6000,
          bookings_count: 1,
          passengers: 6,
          avg_booking_value_inr: 6000,
          direct_costs_inr: null,
          contribution_profit_inr: null,
          contribution_margin_pct: null,
          has_cost_data: false,
          cost_records_count: 0,
        },
      ],
      trip_occupancy: [
        {
          slot_id: 'SLOT_RAFT_1630',
          label: 'Sat 04:30 PM — 16km Rafting',
          activity_id: 'ACT_RAFTING_16KM',
          capacity: 12,
          confirmed_seats: 6,
          held_seats: 0,
          available_seats: 6,
          occupancy_pct: 50,
          status: 'OPEN',
          demand_band: 'moderate',
        },
      ],
      conversion_funnel: [
        { stage: 'Enquiries', count: 10, conversion_from_prev_pct: 100 },
        { stage: 'Seat Holds', count: 4, conversion_from_prev_pct: 40 },
        { stage: 'Confirmed Bookings', count: 1, conversion_from_prev_pct: 25 },
        { stage: 'Check-ins', count: 1, conversion_from_prev_pct: 100 },
      ],
      channel_performance: [
        {
          channel: 'whatsapp',
          enquiries_count: 6,
          bookings_count: 1,
          confirmed_booking_value_inr: 6000,
          avg_booking_value_inr: 6000,
          conversion_rate_pct: 16.7,
        },
      ],
      customer_retention: {
        total_customers: 1,
        new_customers: 1,
        returning_customers: 0,
        repeat_booking_rate_pct: 0,
        avg_booking_value_inr: 6000,
      },
      rescue_recovery: {
        cancelled_booking_value_inr: 0,
        revenue_at_risk_inr: 0,
        recovered_booking_value_inr: 0,
        pending_rescue_cases: 0,
        rebooked_count: 0,
        failed_notifications_count: 0,
      },
      insights: [
        {
          id: 'insight-cost-incomplete',
          category: 'Profitability Tracking',
          detected: 'Cost data incomplete (0.0% of active activities have recorded costs).',
          evidence: 'Confirmed booking value is ₹6,000, with 0 expense record(s) logged.',
          why_it_matters: 'Contribution profit cannot be verified without direct costs.',
          action: 'Add direct costs in the Expense Ledger below.',
          target_tab: 'analytics',
        },
      ],
      scorecard: [
        { label: 'Confirmed Booking Value', value: '₹6,000', target_tab: 'bookings' },
      ],
    } as never);
    vi.spyOn(api, 'listExpenses').mockResolvedValue({
      expenses: [],
      categories: ['guide_instructor', 'equipment', 'transport'],
    } as never);

    render(<CommandCenter />);
    const growthTab = await screen.findByRole('tab', { name: /Growth & Profit/i });
    fireEvent.click(growthTab);

    expect(await screen.findByText(/Where Should I Focus\?/i)).toBeInTheDocument();
    expect(screen.getAllByText(/Cost data incomplete/i).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText(/Cost & Expense Ledger/i)).toBeInTheDocument();
  });

  it('logs out automatically when ApiError status is 401', async () => {
    sessionStorage.setItem('okghumo_owner_token', 'expired-jwt');
    vi.spyOn(api, 'dashboardState').mockRejectedValue(new ApiError('Invalid or expired owner token.', 401));

    render(<CommandCenter />);

    await waitFor(() => {
      expect(screen.getByText(/Owner Console Login/i)).toBeInTheDocument();
    });
    expect(sessionStorage.getItem('okghumo_owner_token')).toBeNull();
  });

  it('does not recreate WebSocket in a loop when ws.onopen fires', async () => {
    sessionStorage.setItem('okghumo_owner_token', 'test-jwt-token');
    const dashSpy = vi.spyOn(api, 'dashboardState').mockResolvedValue(mockDashboardState as never);
    vi.spyOn(api, 'adminListChats').mockResolvedValue({ chats: [] } as never);
    vi.spyOn(api, 'getRescueLedger').mockResolvedValue({
      metrics: { pending_cases_count: 0, rebooked_count: 0, notified_count: 0, failed_count: 0, cancelled_slots_count: 0 },
      cases: [],
    } as never);
    vi.spyOn(api, 'getPromiseBoard').mockResolvedValue({
      summary: {
        promises_created: 0,
        pending_callbacks: 0,
        active_group_size_holds: 0,
        unresolved_safety_questions: 0,
        safety_alarms_count: 0,
        estimated_revenue_at_risk_inr: 0,
      },
      pending_callbacks: [],
      group_size_holds: [],
      safety_alarms: [],
      promises: [],
      verified_rules: [],
      revenue: { unconfirmed_hold_value_inr: 0, recovered_revenue_inr: 0, total_confirmed_revenue_inr: 0 },
    } as never);
    vi.spyOn(api, 'getRiverRoster').mockResolvedValue({ participants: [] } as never);

    const createdSockets: Array<{ close: ReturnType<typeof vi.fn>; onopen?: () => void }> = [];
    const OriginalWS = globalThis.WebSocket;
    class MockWebSocket {
      onopen?: () => void;
      onclose?: () => void;
      onerror?: () => void;
      onmessage?: (ev: MessageEvent) => void;
      close = vi.fn();
      constructor(_url: string, _protocols?: string | string[]) {
        createdSockets.push(this);
      }
    }
    vi.stubGlobal('WebSocket', MockWebSocket as unknown as typeof WebSocket);

    try {
      render(<CommandCenter />);

      await waitFor(() => {
        expect(createdSockets.length).toBe(1);
      });

      act(() => {
        createdSockets[0].onopen?.();
      });

      await waitFor(() => {
        expect(dashSpy).toHaveBeenCalledTimes(1);
      });
      // Must remain 1 socket — ws.onopen must not tear down and recreate the WebSocket
      expect(createdSockets.length).toBe(1);
      expect(createdSockets[0].close).not.toHaveBeenCalled();
    } finally {
      vi.stubGlobal('WebSocket', OriginalWS);
    }
  });

  it('UniversalSlideOverDrawer locks scroll, formats slot_id, and does not steal focus when onClose changes', async () => {
    const triggerBtn = document.createElement('button');
    triggerBtn.textContent = 'Open Guest';
    document.body.appendChild(triggerBtn);
    triggerBtn.focus();

    const leadDetail = {
      lead: { lead_id: 'LEAD_1', name: 'Aarav', phone: '+919876543210', status: 'BOOKED' },
      active_holds: [],
      bookings: [{ booking_id: 'BK_1', slot_id: 'SLOT_RAFT_1500', seats: 2, status: 'CONFIRMED' }],
      enquiries: [],
      safety_screenings: [],
      triage_items: [],
      timeline: [],
      claim_evidence: [],
    };

    try {
      const { rerender } = render(
        <UniversalSlideOverDrawer
          selectedLead={leadDetail}
          selectedTrip={null}
          state={mockDashboardState as never}
          onClose={() => {}}
          onPreviewCancel={() => {}}
          onCancelRescue={() => {}}
          onOpenRosterForSlot={() => {}}
          onInspectCustomer={() => {}}
        />
      );

      expect(document.documentElement.style.overflow).toBe('hidden');
      expect(screen.getByText(/Sat 03:00 PM — 16km Rafting/)).toBeInTheDocument();

      const closeBtn = screen.getByRole('button', { name: 'Close panel' });
      await waitFor(() => {
        expect(document.activeElement).toBe(closeBtn);
      });

      // Move focus to another button inside the drawer (e.g., WhatsApp button or section)
      const waLink = screen.getByRole('link', { name: /WhatsApp/i });
      waLink.focus();
      expect(document.activeElement).toBe(waLink);

      // Re-render with a new inline onClose reference (simulating parent poll re-render)
      rerender(
        <UniversalSlideOverDrawer
          selectedLead={leadDetail}
          selectedTrip={null}
          state={mockDashboardState as never}
          onClose={() => {}}
          onPreviewCancel={() => {}}
          onCancelRescue={() => {}}
          onOpenRosterForSlot={() => {}}
          onInspectCustomer={() => {}}
        />
      );

      // Focus must NOT be stolen back to Close button
      expect(document.activeElement).toBe(waLink);

      // Closing restores overflow and focus
      rerender(
        <UniversalSlideOverDrawer
          selectedLead={null}
          selectedTrip={null}
          state={mockDashboardState as never}
          onClose={() => {}}
          onPreviewCancel={() => {}}
          onCancelRescue={() => {}}
          onOpenRosterForSlot={() => {}}
          onInspectCustomer={() => {}}
        />
      );

      expect(document.documentElement.style.overflow).toBe('');
      expect(document.activeElement).toBe(triggerBtn);
    } finally {
      triggerBtn.remove();
    }
  });
});
