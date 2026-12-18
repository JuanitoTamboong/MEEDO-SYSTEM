import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../supabase/lib/supabase';
import { calculateRentalObligation, getOverdueStallIds, getRentalCoverageEndDate } from '../lib/finance';
import { getStallPaymentStatus } from '../lib/stall-payment-status';
import { Pagination } from '../components/Pagination';
import { usePaginatedItems } from '../lib/usePaginatedItems';
import '../css/stall-monitoring.css';

interface Stall {
  id: number;
  stall_number: string;
  status: string;
  monthly_rent: number;
  tenant_name: string | null;
  contact_number: string | null;
  section_name: string | null;
  payment_status: string;
  due_date: string | null;
  area_sqm: number;
}

interface OverduePayment {
  id: number;
  stall_id: number;
  stall_number: string;
  tenant_name: string | null;
  section_name: string | null;
  amount: number;
  due_date: Date | null;
  penalty: number;
  grace_period_days: number;
  total_due: number;
}

export default function StallMonitoring() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [stalls, setStalls] = useState<Stall[]>([]);
  const [overdueList, setOverdueList] = useState<OverduePayment[]>([]);
  const [sections, setSections] = useState<string[]>([]);

  const [searchQuery, setSearchQuery] = useState('');
  const [sectionFilter, setSectionFilter] = useState(() => searchParams.get('section') || 'all');
  const [statusFilter, setStatusFilter] = useState(() => {
    const status = searchParams.get('status');
    return status && ['Occupied', 'Vacant', 'Under Maintenance'].includes(status) ? status : 'all';
  });
  const [paymentFilter, setPaymentFilter] = useState(() => {
    const payment = searchParams.get('payment');
    return payment && ['Paid', 'Unpaid', 'Overdue'].includes(payment) ? payment : 'all';
  });
  const [isLoading, setIsLoading] = useState(true);

  const fetchData = useCallback(async () => {
    try {
      const [
        { data: stallsData, error: stallsError },
        { data: tenantsData, error: tenantsError },
        { data: sectionsData, error: sectionsError },
        { data: paymentsData, error: paymentsError }
      ] = await Promise.all([
        supabase.from('stalls').select('*'),
        supabase.from('tenants').select('*').eq('status', 'active'),
        supabase.from('sections').select('*'),
        supabase.from('payments').select('*').order('due_date', { ascending: true })
      ]);

      if (stallsError) throw stallsError;
      if (tenantsError) throw tenantsError;
      if (sectionsError) throw sectionsError;
      if (paymentsError) throw paymentsError;

      const today = new Date();
      today.setHours(0, 0, 0, 0);
      const overdueStallIds = getOverdueStallIds(paymentsData || []);

      const mappedStalls: Stall[] = (stallsData || []).map((stall) => {
        const activeTenant = tenantsData?.find(
          (tenant) => tenant.stall_id === stall.id
        );

        const stallPayments = (paymentsData || []).filter(
          (payment) => payment.stall_id === stall.id
        );

        const currentDueBill = stallPayments.find((payment) => {
          if (payment.status === 'Paid') return false;
          const dueDate = new Date(payment.due_date);
          dueDate.setHours(0, 0, 0, 0);
          return dueDate <= today;
        });

        const nextBill = stallPayments.find((payment) => {
          if (payment.status === 'Paid') return false;
          const dueDate = new Date(payment.due_date);
          dueDate.setHours(0, 0, 0, 0);
          return dueDate > today;
        });

        const activeBill = currentDueBill || nextBill;
        const section = sectionsData?.find(
          (item) => item.id === stall.section_id
        );

        const paymentStatus = overdueStallIds.has(stall.id)
          ? 'Overdue'
          : getStallPaymentStatus(stall.status, activeTenant, stallPayments, today);

        return {
          id: stall.id,
          stall_number: stall.stall_number,
          status: stall.status,
          monthly_rent: stall.monthly_rent,
          tenant_name: activeTenant?.full_name || null,
          contact_number: activeTenant?.contact_number || null,
          section_name: section?.section_name || null,
          payment_status: paymentStatus,
          due_date: activeBill?.due_date || null,
          area_sqm: Number(stall.area_sqm || 0)
        };
      });

      setStalls(mappedStalls);

      const overdueAccounts = new Map<number, OverduePayment & { has_overdue: boolean }>();
      (paymentsData || []).forEach((payment) => {
        if (payment.status === 'Paid') return;

        const coverageEndDate = getRentalCoverageEndDate(payment.due_date);
        const gracePeriodDays = payment.grace_period_days || 3;
        const obligation = calculateRentalObligation(
          payment.amount,
          payment.amount_paid,
          coverageEndDate,
          gracePeriodDays
        );
        const stall = stallsData?.find(
          (item) => item.id === payment.stall_id
        );
        const section = sectionsData?.find(
          (item) => item.id === stall?.section_id
        );
        let account = overdueAccounts.get(payment.stall_id);
        if (!account) {
          account = {
            id: payment.id,
            stall_id: payment.stall_id,
            stall_number: stall?.stall_number || '—',
            tenant_name: payment.tenant_name || null,
            section_name: section?.section_name || null,
            amount: 0,
            due_date: null,
            penalty: 0,
            grace_period_days: gracePeriodDays,
            total_due: 0,
            has_overdue: false
          };
          overdueAccounts.set(payment.stall_id, account);
        }

        account.amount += obligation.principal;
        if (obligation.overdueDays > 0 && coverageEndDate) {
          if (!account.has_overdue || !account.due_date || coverageEndDate < account.due_date) {
            account.id = payment.id;
            account.due_date = coverageEndDate;
            account.grace_period_days = gracePeriodDays;
          }
          account.penalty += obligation.penalty;
          account.has_overdue = true;
        }
        account.total_due = account.amount + account.penalty;
      });

      const overdueList: OverduePayment[] = [];
      overdueAccounts.forEach(({ has_overdue, ...account }) => {
        if (has_overdue) overdueList.push(account);
      });
      setOverdueList(overdueList);
      setSections([
        ...new Set((sectionsData || []).map((section) => section.section_name))
      ]);
    } catch (error) {
      console.error('Error fetching stall monitoring data:', error);
    } finally {
      setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  const filteredStalls = stalls.filter((stall) => {
    const search = searchQuery.toLowerCase().trim();

    const matchesSearch =
      (stall.tenant_name || '').toLowerCase().includes(search) ||
      stall.stall_number.toLowerCase().includes(search) ||
      (stall.section_name || '').toLowerCase().includes(search) ||
      (stall.contact_number || '').toLowerCase().includes(search);

    const matchesSection =
      sectionFilter === 'all'
      || (sectionFilter === 'Unassigned' && !stall.section_name)
      || stall.section_name === sectionFilter;

    const matchesStatus =
      statusFilter === 'all' || stall.status === statusFilter;

    const matchesPayment =
      paymentFilter === 'all'
      || (paymentFilter === 'Unpaid' && stall.payment_status === 'Pending')
      || stall.payment_status === paymentFilter;

    return matchesSearch && matchesSection && matchesStatus && matchesPayment;
  });
  const totalStalls = stalls.length;
  const availableCount = stalls.filter(stall => stall.status === 'Vacant').length;
  const occupiedCount = stalls.filter(stall => stall.status === 'Occupied').length;
  const maintenanceCount = stalls.filter(stall => stall.status === 'Under Maintenance').length;
  const paidCount = stalls.filter(stall => stall.payment_status === 'Paid').length;
  const unpaidCount = stalls.filter(stall => stall.payment_status === 'Pending').length;
  const overdueCount = stalls.filter(stall => stall.payment_status === 'Overdue').length;
  const hasUnassignedStalls = stalls.some(stall => !stall.section_name);
  const paginationResetKey = JSON.stringify([
    searchQuery,
    sectionFilter,
    statusFilter,
    paymentFilter
  ]);
  const paginatedStalls = usePaginatedItems(filteredStalls, paginationResetKey);
  const paginatedOverdue = usePaginatedItems(overdueList, 'overdue');

  const exportTable = () => {
    const headers = [
      'Stall #',
      'Tenant',
      'Section',
      'Stall Status',
      'Contact',
      'Monthly Rent',
      'Payment Status'
    ];

    // ✅ FIX: Add BOM (\uFEFF) to fix special characters like em-dash (—)
    const csvRows = ['\uFEFF' + headers.join(',')];

    filteredStalls.forEach((stall) => {
      const row = [
        stall.stall_number,
        stall.tenant_name || '',
        stall.section_name || '',
        stall.status === 'Vacant' ? 'Available' : stall.status,
        // ✅ FIX: Add a tab (\t) before the number to force Excel to treat it as TEXT
        stall.contact_number ? `\t${stall.contact_number}` : '',
        stall.monthly_rent,
        stall.status === 'Occupied' && stall.tenant_name
          ? stall.payment_status === 'Pending'
            ? 'Unpaid'
            : stall.payment_status
          : ''
      ];

      csvRows.push(
        row
          .map((value) => `"${String(value).replace(/"/g, '""')}"`)
          .join(',')
      );
    });

    const blob = new Blob([csvRows.join('\n')], {
      type: 'text/csv;charset=utf-8;'
    });

    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');

    link.href = url;
    link.download = `stall-monitoring-${new Date()
      .toISOString()
      .split('T')[0]}.csv`;

    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    window.URL.revokeObjectURL(url);
  };

  const formatCurrency = (amount: number) =>
    amount.toLocaleString('en-PH', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });

  return (
    <div className="content-wrapper stall-monitoring-page">
      <div className="page-header">
        <div>
          <h1>Stall Monitoring</h1>
          <p>Monitor rent payments and stall statuses.</p>
        </div>

        <div className="header-tools">
          <div className="input-with-icon">
            <i className="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
            <input
              type="search"
              placeholder="Search stall, tenant, section, or contact..."
              value={searchQuery}
              onChange={(event) => setSearchQuery(event.target.value)}
              aria-label="Search stall, tenant, section, or contact"
            />
          </div>

          <button className="btn-secondary" onClick={exportTable}>
            <i className="fa-solid fa-download" aria-hidden="true"></i>
            Export
          </button>
        </div>
      </div>

      <section className="stall-status-overview" aria-labelledby="stall-status-heading">
        <h2 id="stall-status-heading" className="metric-group-heading">Stall Availability</h2>
        <div className="metric-row">
          <div className="metric-box">
            <div className="metric-icon blue">
              <i className="fa-solid fa-store" aria-hidden="true"></i>
            </div>
            <div className="metric-data">
              <div className="metric-label">Total Stalls</div>
              <div className="metric-value">{totalStalls}</div>
            </div>
          </div>

          <div className="metric-box">
            <div className="metric-icon green">
              <i className="fa-solid fa-door-open" aria-hidden="true"></i>
            </div>
            <div className="metric-data">
              <div className="metric-label">Available</div>
              <div className="metric-value">{availableCount}</div>
            </div>
          </div>

          <div className="metric-box">
            <div className="metric-icon blue">
              <i className="fa-solid fa-user-check" aria-hidden="true"></i>
            </div>
            <div className="metric-data">
              <div className="metric-label">Occupied</div>
              <div className="metric-value">{occupiedCount}</div>
            </div>
          </div>

          <div className="metric-box">
            <div className="metric-icon orange">
              <i className="fa-solid fa-screwdriver-wrench" aria-hidden="true"></i>
            </div>
            <div className="metric-data">
              <div className="metric-label">Under Maintenance</div>
              <div className="metric-value">{maintenanceCount}</div>
            </div>
          </div>
        </div>
      </section>

      <section className="payment-status-overview" aria-labelledby="payment-status-heading">
        <h2 id="payment-status-heading" className="metric-group-heading">Rental Payment Status</h2>
        <div className="metric-row payment-metric-row">
          <div className="metric-box">
            <div className="metric-icon green">
              <i className="fa-solid fa-circle-check" aria-hidden="true"></i>
            </div>
            <div className="metric-data">
              <div className="metric-label">Paid</div>
              <div className="metric-value">{paidCount}</div>
            </div>
          </div>

          <div className="metric-box">
            <div className="metric-icon orange">
              <i className="fa-solid fa-clock" aria-hidden="true"></i>
            </div>
            <div className="metric-data">
              <div className="metric-label">Unpaid</div>
              <div className="metric-value">{unpaidCount}</div>
            </div>
          </div>

          <div className="metric-box">
            <div className="metric-icon red">
              <i className="fa-solid fa-triangle-exclamation" aria-hidden="true"></i>
            </div>
            <div className="metric-data">
              <div className="metric-label">Overdue</div>
              <div className="metric-value">{overdueCount}</div>
            </div>
          </div>
        </div>
      </section>

      <div className="data-panel">
        <div className="data-header">
          <div className="stall-directory-title">
            <h2>Stall Directory</h2>
            <p>Showing {filteredStalls.length} of {totalStalls} stalls</p>
          </div>

          <div className="filters">
            <select
              value={sectionFilter}
              onChange={(event) => setSectionFilter(event.target.value)}
              aria-label="Filter by section"
            >
              <option value="all">All Sections</option>
              {sections.map((section) => (
                <option key={section} value={section}>
                  {section}
                </option>
              ))}
              {hasUnassignedStalls && <option value="Unassigned">Unassigned</option>}
            </select>

            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              aria-label="Filter by stall status"
            >
              <option value="all">All Status</option>
              <option value="Occupied">Occupied</option>
              <option value="Vacant">Available</option>
              <option value="Under Maintenance">Under Maintenance</option>
            </select>
            <select
              value={paymentFilter}
              onChange={(event) => setPaymentFilter(event.target.value)}
              aria-label="Filter by payment status"
            >
              <option value="all">All Payment Status</option>
              <option value="Paid">Paid</option>
              <option value="Unpaid">Unpaid</option>
              <option value="Overdue">Overdue</option>
            </select>
            {(searchQuery || sectionFilter !== 'all' || statusFilter !== 'all' || paymentFilter !== 'all') && (
              <button
                type="button"
                className="filter-reset"
                onClick={() => {
                  setSearchQuery('');
                  setSectionFilter('all');
                  setStatusFilter('all');
                  setPaymentFilter('all');
                  setSearchParams({}, { replace: true });
                }}
              >
                Clear filters
              </button>
            )}
          </div>
        </div>

        <div className="table-responsive">
          {isLoading ? (
            <div className="loading-state">
              <div className="loading-spinner"></div>
              <p>Loading stalls...</p>
            </div>
          ) : (
            <table id="stallsTable">
              <thead>
                <tr>
                  <th>No.</th>
                  <th>Stall #</th>
                  <th>Tenant</th>
                  <th>Section</th>
                  <th>Stall Area</th>
                  <th>Contact</th>
                  <th>Monthly Rent</th>
                  <th>Stall Status</th>
                  <th>Payment Status</th>
                  <th>Actions</th>
                </tr>
              </thead>

              <tbody>
                {filteredStalls.length === 0 ? (
                  <tr>
                    <td colSpan={10} className="empty-state">
                      No stalls found.
                    </td>
                  </tr>
                ) : (
                  paginatedStalls.items.map((stall, index) => {
                    const stallStatusLabel = stall.status === 'Vacant' ? 'Available' : stall.status;
                    const stallStatusClass = stall.status === 'Occupied'
                      ? 'status-occupied'
                      : stall.status === 'Under Maintenance'
                        ? 'status-maintenance'
                        : 'status-available';
                    const paymentStatusLabel = stall.status === 'Occupied' && stall.tenant_name
                      ? stall.payment_status === 'Pending'
                        ? 'Unpaid'
                        : stall.payment_status
                      : '—';
                    const paymentStatusClass = stall.payment_status === 'Paid'
                      ? 'status-paid'
                      : stall.payment_status === 'Overdue'
                        ? 'status-overdue'
                        : 'status-pending';

                    return (
                      <tr key={stall.id}>
                        <td>{(paginatedStalls.currentPage - 1) * paginatedStalls.pageSize + index + 1}</td>
                        <td>
                          <strong>{stall.stall_number}</strong>
                        </td>
                        <td>{stall.tenant_name || '—'}</td>
                        <td>{stall.section_name || '—'}</td>
                        <td>{stall.area_sqm ? `${stall.area_sqm} sqm` : '—'}</td>
                        <td>{stall.contact_number || '—'}</td>
                        <td>₱{formatCurrency(stall.monthly_rent)}</td>
                        <td>
                          <span className={`status-badge ${stallStatusClass}`}>
                            {stallStatusLabel}
                          </span>
                        </td>
                        <td>
                          {paymentStatusLabel === '—' ? (
                            paymentStatusLabel
                          ) : (
                            <>
                              <span className={`status-badge ${paymentStatusClass}`}>
                                {paymentStatusLabel}
                              </span>
                              {stall.payment_status !== 'Paid' && stall.due_date && (
                                <div className="sub-text">
                                  Due:{' '}
                                  {new Date(stall.due_date).toLocaleDateString(
                                    'en-US',
                                    { month: 'short', day: 'numeric' }
                                  )}
                                </div>
                              )}
                            </>
                          )}
                        </td>

                        <td>
                          <div className="action-buttons">
                            <button
                              type="button"
                              className="btn-action"
                              title="View"
                              aria-label={`View stall ${stall.stall_number}`}
                              onClick={() =>
                                navigate(
                                  `/stall-details?stall=${encodeURIComponent(
                                    stall.stall_number
                                  )}`
                                )
                              }
                            >
                              <i className="fa-solid fa-eye" aria-hidden="true"></i>
                            </button>

                            <button
                              type="button"
                              className={`btn-action reminder ${(!stall.tenant_name || stall.payment_status !== 'Pending') ? 'is-hidden' : ''}`}
                              title="Send Reminder"
                              aria-label={`Send reminder for stall ${stall.stall_number}`}
                              onClick={() =>
                                navigate(`/send-reminder?stall=${stall.id}`)
                              }
                              disabled={!stall.tenant_name || stall.payment_status !== 'Pending'}
                            >
                              <i className="fa-solid fa-bell" aria-hidden="true"></i>
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          )}
        </div>
        {!isLoading && filteredStalls.length > 0 && (
          <Pagination
            currentPage={paginatedStalls.currentPage}
            pageCount={paginatedStalls.pageCount}
            pageSize={paginatedStalls.pageSize}
            totalItems={filteredStalls.length}
            onPageChange={paginatedStalls.setPage}
          />
        )}
      </div>

      {!isLoading && overdueList.length > 0 && (
        <div className="data-panel overdue-panel">
          <div className="data-header overdue-header">
            <h2>
              <i
                className="fa-solid fa-exclamation-triangle"
                aria-hidden="true"
              ></i>
              Overdue Accounts (25% Penalty Applied)
            </h2>
          </div>

          <div className="table-responsive">
            <table className="overdue-table">
              <thead>
                <tr>
                  <th>No.</th>
                  <th>Stall #</th>
                  <th>Tenant</th>
                  <th>Section</th>
                  <th>Amount Due</th>
                  <th>Due Date</th>
                  <th>Days Overdue</th>
                  <th>Penalty</th>
                  <th>Total Due</th>
                  <th>Actions</th>
                </tr>
              </thead>

              <tbody>
                {paginatedOverdue.items.map((overdue, index) => {
                  const todayForCalc = new Date();
                  todayForCalc.setHours(0, 0, 0, 0);

                  const penaltyStartDate = overdue.due_date
                    ? new Date(overdue.due_date)
                    : todayForCalc;
                  penaltyStartDate.setDate(penaltyStartDate.getDate() + overdue.grace_period_days);
                  penaltyStartDate.setHours(0, 0, 0, 0);

                  const diffTime = todayForCalc.getTime() - penaltyStartDate.getTime();
                  const daysOverdue = Math.max(0, Math.floor(diffTime / (1000 * 60 * 60 * 24)));

                  return (
                    <tr key={overdue.id}>
                      <td>{(paginatedOverdue.currentPage - 1) * paginatedOverdue.pageSize + index + 1}</td>
                      <td>
                        <strong className="overdue-stall-number">
                          {overdue.stall_number}
                        </strong>
                      </td>
                      <td>{overdue.tenant_name || '—'}</td>
                      <td>{overdue.section_name || '—'}</td>
                      <td>₱{formatCurrency(overdue.amount)}</td>
                      <td>
                        {overdue.due_date?.toLocaleDateString('en-US', {
                          month: 'short',
                          day: 'numeric',
                          year: 'numeric'
                        }) || '—'}
                      </td>
                      <td>{daysOverdue} days</td>
                      <td className="penalty-amount">
                        + ₱{formatCurrency(overdue.penalty)}
                      </td>
                      <td>
                        <strong className="total-due">
                          ₱{formatCurrency(overdue.total_due)}
                        </strong>
                      </td>
                      <td>
                        <div className="action-buttons">
                          <button
                            type="button"
                            className="btn-action"
                            title="View"
                            aria-label={`View overdue stall ${overdue.stall_number}`}
                            onClick={() =>
                              navigate(
                                `/stall-details?stall=${encodeURIComponent(
                                  overdue.stall_number
                                )}`
                              )
                            }
                          >
                            <i
                              className="fa-solid fa-eye"
                              aria-hidden="true"
                            ></i>
                          </button>

                          <button
                            type="button"
                            className="btn-action reminder"
                            title="Send Notice"
                            aria-label={`Send overdue notice for stall ${overdue.stall_number}`}
                            onClick={() =>
                              navigate(`/send-notice?payment=${overdue.id}`)
                            }
                          >
                            <i
                              className="fa-solid fa-envelope"
                              aria-hidden="true"
                            ></i>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={paginatedOverdue.currentPage}
            pageCount={paginatedOverdue.pageCount}
            pageSize={paginatedOverdue.pageSize}
            totalItems={overdueList.length}
            onPageChange={paginatedOverdue.setPage}
          />
        </div>
      )}
    </div>
  );
}