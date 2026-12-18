import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { supabase } from '../supabase/lib/supabase';
import { Pagination } from '../components/Pagination';
import { usePaginatedItems } from '../lib/usePaginatedItems';
import '../css/tenant-directory.css';

interface TenantRow {
  id: number;
  full_name: string;
  business_name: string;
  contact_number: string;
  status: string;
  stall: {
    stall_number: string;
    monthly_rent: number;
    section_name: string | null;
  } | null;
  contractStatus: string;
  paymentStatus: string;
}

export default function TenantDirectory() {
  const [searchParams] = useSearchParams();
  const [rows, setRows] = useState<TenantRow[]>([]);
  const [search, setSearch] = useState(() => searchParams.get('search') || '');
  const [sectionFilter, setSectionFilter] = useState('all');
  const [paymentFilter, setPaymentFilter] = useState('all');
  const [contractFilter, setContractFilter] = useState('all');
  const [tenantFilter, setTenantFilter] = useState(() => {
    const status = searchParams.get('tenant');
    return status === 'active' || status === 'inactive' ? status : 'all';
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [tenantToDelete, setTenantToDelete] = useState<TenantRow | null>(null);
  const [isDeletingTenant, setIsDeletingTenant] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [deleteSuccess, setDeleteSuccess] = useState('');

  useEffect(() => {
    let active = true;

    async function load() {
      setLoading(true);
      setError('');

      try {
        const [
          { data: tenants, error: tenantError },
          { data: contracts, error: contractError },
          { data: payments, error: paymentError }
        ] = await Promise.all([
          supabase
            .from('tenants')
            .select('*, stalls(id, stall_number, monthly_rent, sections(section_name))')
            .order('full_name'),
          supabase.from('contracts').select('tenant_id, status'),
          supabase.from('payments').select('tenant_id, stall_id, status, due_date')
        ]);

        const queryError = tenantError || contractError || paymentError;
        if (queryError) throw queryError;
        if (!active) return;

        const mapped = (tenants || []).map((tenant: any): TenantRow => {
          const contract = (contracts || []).find((item: any) => item.tenant_id === tenant.id);
          const tenantPayments = (payments || []).filter((payment: any) =>
            payment.tenant_id === tenant.id ||
            (!payment.tenant_id && payment.stall_id === tenant.stall_id)
          );
          const overdue = tenantPayments.some((payment: any) =>
            payment.status === 'Overdue' ||
            (payment.status !== 'Paid' &&
              payment.due_date &&
              new Date(`${payment.due_date}T00:00:00`) < new Date())
          );
          const unpaid = tenantPayments.some((payment: any) => payment.status !== 'Paid');
          const section = tenant.stalls?.sections?.section_name || null;

          return {
            id: tenant.id,
            full_name: tenant.full_name,
            business_name: tenant.business_name,
            contact_number: tenant.contact_number,
            status: tenant.status,
            stall: tenant.stalls ? {
              stall_number: tenant.stalls.stall_number,
              monthly_rent: Number(tenant.stalls.monthly_rent || 0),
              section_name: section
            } : null,
            contractStatus: contract?.status || 'No Contract',
            paymentStatus: overdue
              ? 'Overdue'
              : unpaid
                ? 'Unpaid'
                : tenantPayments.length
                  ? 'Paid'
                  : 'No Obligation'
          };
        });

        setRows(mapped);
      } catch (loadError) {
        if (active) {
          setError(loadError instanceof Error ? loadError.message : 'Unable to load tenant records.');
        }
      } finally {
        if (active) setLoading(false);
      }
    }

    void load();
    return () => { active = false; };
  }, [reloadKey]);

  const sections = [...new Set(rows.map(row => row.stall?.section_name).filter(Boolean))] as string[];
  const filtered = rows.filter(row => {
    const haystack = [
      row.full_name,
      row.business_name,
      row.contact_number,
      row.stall?.stall_number,
      row.stall?.section_name
    ].filter(Boolean).join(' ').toLowerCase();
    const matchesSearch = haystack.includes(search.trim().toLowerCase());
    const matchesSection = sectionFilter === 'all' || row.stall?.section_name === sectionFilter;
    const matchesPayment = paymentFilter === 'all' || row.paymentStatus === paymentFilter;
    const matchesContract = contractFilter === 'all' || row.contractStatus === contractFilter;
    const matchesTenant = tenantFilter === 'all' || row.status.toLowerCase() === tenantFilter;
    return matchesSearch && matchesSection && matchesPayment && matchesContract && matchesTenant;
  });
  const paginatedRows = usePaginatedItems(
    filtered,
    JSON.stringify([search, sectionFilter, paymentFilter, contractFilter, tenantFilter])
  );

  const activeCount = rows.filter(row => row.status.toLowerCase() === 'active').length;
  const inactiveCount = rows.filter(row => row.status.toLowerCase() === 'inactive').length;
  const overdueCount = rows.filter(row => row.paymentStatus === 'Overdue').length;
  const showReactivationNotice = searchParams.get('action') === 'reactivate';
  const requestedStallId = searchParams.get('stall');
  const hasFilters = search.trim() !== '' || sectionFilter !== 'all' || paymentFilter !== 'all'
    || contractFilter !== 'all' || tenantFilter !== 'all';

  function clearFilters() {
    setSearch('');
    setSectionFilter('all');
    setPaymentFilter('all');
    setContractFilter('all');
    setTenantFilter('all');
  }

  async function deleteInactiveTenant() {
    if (!tenantToDelete) return;

    setIsDeletingTenant(true);
    setDeleteError('');
    try {
      const { error: deleteTenantError } = await supabase.rpc('delete_inactive_tenant', {
        p_tenant_id: tenantToDelete.id
      });
      if (deleteTenantError) throw deleteTenantError;

      setRows(currentRows => currentRows.filter(row => row.id !== tenantToDelete.id));
      setDeleteSuccess(`Inactive tenant "${tenantToDelete.full_name}" and its linked records were permanently deleted.`);
      setTenantToDelete(null);
    } catch (deleteError) {
      const errorMessage = deleteError && typeof deleteError === 'object'
        && 'message' in deleteError && typeof deleteError.message === 'string'
        ? deleteError.message
        : 'An unexpected error occurred while deleting this tenant.';
      const errorCode = deleteError && typeof deleteError === 'object'
        && 'code' in deleteError && typeof deleteError.code === 'string'
        ? deleteError.code
        : '';
      setDeleteError(errorCode === 'PGRST202' || /delete_inactive_tenant|schema cache/i.test(errorMessage)
        ? 'The delete function is not installed in the database yet. Apply the delete_inactive_tenant function and grants from my-database-sql/meedo.sql, then retry.'
        : errorMessage);
    } finally {
      setIsDeletingTenant(false);
    }
  }

  return (
    <div className="content-wrapper tenant-directory-page">
      <header className="tenant-directory-heading">
        <div className="tenant-directory-heading-copy">
          <span className="tenant-directory-eyebrow"><i className="fa-solid fa-users"></i> Tenant Management</span>
          <h1>Tenant Directory</h1>
          <p>Find tenant records, review stall assignments, and check account status in one place.</p>
        </div>
        <Link className="tenant-directory-add" to="/register-tenant">
          <i className="fa-solid fa-user-plus"></i>
          <span>Register Tenant</span>
        </Link>
      </header>

      <section className="tenant-directory-summary" aria-label="Tenant overview">
        <article className="tenant-summary-card">
          <span className="tenant-summary-icon summary-icon-green"><i className="fa-solid fa-user-check"></i></span>
          <span className="tenant-summary-copy"><small>Active Tenants</small><strong>{activeCount}</strong><em>Currently registered</em></span>
        </article>
        <article className="tenant-summary-card">
          <span className="tenant-summary-icon summary-icon-blue"><i className="fa-solid fa-user-slash"></i></span>
          <span className="tenant-summary-copy"><small>Inactive Tenants</small><strong>{inactiveCount}</strong><em>Vacated or no longer active</em></span>
        </article>
        <article className="tenant-summary-card">
          <span className="tenant-summary-icon summary-icon-red"><i className="fa-solid fa-triangle-exclamation"></i></span>
          <span className="tenant-summary-copy"><small>Overdue Accounts</small><strong>{overdueCount}</strong><em>Needs follow-up</em></span>
        </article>
      </section>

      <section className="tenant-directory-panel">
        <div className="tenant-directory-panel-heading">
          <div>
            <h2>Registered Tenants</h2>
            <p>{loading ? 'Updating tenant records…' : `${filtered.length} of ${rows.length} tenants shown`}</p>
          </div>
          {hasFilters && (
            <button type="button" className="tenant-clear-link" onClick={clearFilters}>
              <i className="fa-solid fa-xmark"></i> Clear filters
            </button>
          )}
        </div>

        <div className="tenant-directory-filters">
          <label className="tenant-search">
            <i className="fa-solid fa-magnifying-glass" aria-hidden="true"></i>
            <input
              type="search"
              placeholder="Search name, business, stall, section, or contact"
              value={search}
              onChange={event => setSearch(event.target.value)}
              aria-label="Search tenants"
            />
            {search && (
              <button type="button" aria-label="Clear search" onClick={() => setSearch('')}>
                <i className="fa-solid fa-xmark"></i>
              </button>
            )}
          </label>
          <label className="tenant-filter">
            <span>Section</span>
            <select value={sectionFilter} onChange={event => setSectionFilter(event.target.value)}>
              <option value="all">All sections</option>
              {sections.map(section => <option key={section} value={section}>{section}</option>)}
            </select>
          </label>
          <label className="tenant-filter">
            <span>Tenant</span>
            <select value={tenantFilter} onChange={event => setTenantFilter(event.target.value)}>
              <option value="all">All tenants</option>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </label>
          <label className="tenant-filter">
            <span>Contract</span>
            <select value={contractFilter} onChange={event => setContractFilter(event.target.value)}>
              <option value="all">All contracts</option>
              {[...new Set(rows.map(row => row.contractStatus))].map(status => (
                <option key={status} value={status}>{status}</option>
              ))}
            </select>
          </label>
          <label className="tenant-filter">
            <span>Payment</span>
            <select value={paymentFilter} onChange={event => setPaymentFilter(event.target.value)}>
              <option value="all">All payment statuses</option>
              <option value="Paid">Paid</option>
              <option value="Unpaid">Unpaid</option>
              <option value="Overdue">Overdue</option>
              <option value="No Obligation">No obligation</option>
            </select>
          </label>
        </div>

        {showReactivationNotice && (
          <div className="tenant-directory-message tenant-directory-reactivation" role="status">
            <i className="fa-solid fa-circle-info"></i>
            <div>
              <strong>Inactive tenant record found</strong>
              <span>Review the matching record and choose Reactivate to continue registration.</span>
            </div>
          </div>
        )}

        {deleteSuccess && (
          <div className="tenant-directory-message tenant-directory-success" role="status">
            <i className="fa-solid fa-circle-check"></i>
            <span>{deleteSuccess}</span>
            <button type="button" aria-label="Dismiss message" onClick={() => setDeleteSuccess('')}>
              <i className="fa-solid fa-xmark"></i>
            </button>
          </div>
        )}

        {error ? (
          <div className="tenant-directory-message tenant-directory-error" role="alert">
            <i className="fa-solid fa-circle-exclamation"></i>
            <div><strong>Couldn’t load tenant records</strong><span>{error}</span></div>
            <button type="button" onClick={() => setReloadKey(value => value + 1)}>Try again</button>
          </div>
        ) : loading ? (
          <div className="tenant-directory-message" role="status">
            <span className="tenant-directory-spinner"></span>
            <span>Loading tenant records…</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="tenant-directory-empty">
            <span><i className="fa-solid fa-users"></i></span>
            <h3>{rows.length === 0 ? 'No tenants registered yet' : 'No matching tenants'}</h3>
            <p>{rows.length === 0 ? 'Register a tenant to start building the directory.' : 'Try a different search or remove some filters.'}</p>
            {rows.length === 0
              ? <Link to="/register-tenant" className="tenant-directory-add"><i className="fa-solid fa-user-plus"></i> Register Tenant</Link>
              : <button type="button" className="tenant-clear-link" onClick={clearFilters}>Clear filters</button>}
          </div>
        ) : (
          <div className="tenant-directory-table-wrap">
            <table className="tenant-directory-table">
              <thead>
                <tr>
                  <th style={{ width: '56px' }}>No.</th>
                  <th>Tenant</th>
                  <th>Stall & Section</th>
                  <th>Contact</th>
                  <th>Monthly Rent</th>
                  <th>Contract</th>
                  <th>Payment</th>
                  <th><span className="visually-hidden">Actions</span></th>
                </tr>
              </thead>
              <tbody>
                {paginatedRows.items.map((row, index) => (
                  <tr key={row.id}>
                    <td>{(paginatedRows.currentPage - 1) * paginatedRows.pageSize + index + 1}</td>
                    <td>
                      <div className="tenant-directory-person">
                        <span className="tenant-avatar">{row.full_name.trim().charAt(0).toUpperCase() || '?'}</span>
                        <span className="tenant-person-copy">
                          <strong>{row.full_name}</strong>
                          <small>{row.business_name || 'No business name'}</small>
                        </span>
                      </div>
                    </td>
                    <td>
                      {row.stall ? (
                        <span className="tenant-stall-info">
                          <strong>{row.stall.stall_number}</strong>
                          <small>{row.stall.section_name || 'Section not assigned'}</small>
                        </span>
                      ) : <span className="tenant-no-value">No stall assigned</span>}
                    </td>
                    <td>{row.contact_number || <span className="tenant-no-value">Not provided</span>}</td>
                    <td className="tenant-rent">
                      {row.stall
                        ? `₱${row.stall.monthly_rent.toLocaleString('en-PH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        : '—'}
                    </td>
                    <td><span className={`tenant-status-pill contract-${row.contractStatus.toLowerCase().replace(/\s+/g, '-')}`}>{row.contractStatus}</span></td>
                    <td><span className={`tenant-status-pill payment-${row.paymentStatus.toLowerCase().replace(/\s+/g, '-')}`}>{row.paymentStatus}</span></td>
                    <td>
                      <div className="tenant-row-actions">
                        {row.status.toLowerCase() === 'inactive' && (
                          <>
                            <Link
                              className="tenant-row-action"
                              to={`/register-tenant?reactivate=${row.id}${requestedStallId ? `&stall=${encodeURIComponent(requestedStallId)}` : ''}`}
                              title="Reactivate tenant"
                              aria-label={`Reactivate ${row.full_name}`}
                            >
                              <i className="fa-solid fa-user-check"></i>
                            </Link>
                            <button
                              type="button"
                              className="tenant-row-action tenant-row-action-delete"
                              title="Permanently delete inactive tenant"
                              aria-label={`Delete ${row.full_name} and all linked records`}
                              onClick={() => {
                                setDeleteError('');
                                setTenantToDelete(row);
                              }}
                            >
                              <i className="fa-solid fa-trash"></i>
                            </button>
                          </>
                        )}
                        {row.status.toLowerCase() === 'active' && (
                          <Link className="tenant-row-action" to={`/edit-tenant?id=${row.id}`} title="Edit tenant" aria-label={`Edit ${row.full_name}`}>
                            <i className="fa-solid fa-pen"></i>
                          </Link>
                        )}
                        {row.stall && (
                          <Link
                            className="tenant-row-action"
                            to={`/stall-details?stall=${encodeURIComponent(row.stall.stall_number)}`}
                            title="View stall details"
                            aria-label={`View stall ${row.stall.stall_number}`}
                          >
                            <i className="fa-solid fa-arrow-up-right-from-square"></i>
                          </Link>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {!error && !loading && filtered.length > 0 && (
          <Pagination
            currentPage={paginatedRows.currentPage}
            pageCount={paginatedRows.pageCount}
            pageSize={paginatedRows.pageSize}
            totalItems={filtered.length}
            onPageChange={paginatedRows.setPage}
          />
        )}

        {tenantToDelete && (
          <div
            className="tenant-delete-modal-backdrop"
            onClick={event => {
              if (event.target === event.currentTarget && !isDeletingTenant) setTenantToDelete(null);
            }}
          >
            <section
              className="tenant-delete-modal"
              role="alertdialog"
              aria-modal="true"
              aria-labelledby="tenant-delete-title"
              aria-describedby="tenant-delete-description"
            >
              <div className="tenant-delete-modal-icon"><i className="fa-solid fa-trash"></i></div>
              <h2 id="tenant-delete-title">Permanently delete inactive tenant?</h2>
              <p id="tenant-delete-description">
                This will permanently delete <strong>{tenantToDelete.full_name}</strong> and linked payment,
                receipt, contract, reminder, and correction records. This cannot be undone. An audit entry
                recording the deletion will be retained.
              </p>
              {deleteError && <p className="tenant-delete-error" role="alert">{deleteError}</p>}
              <div className="tenant-delete-modal-actions">
                <button
                  type="button"
                  className="tenant-delete-cancel"
                  onClick={() => setTenantToDelete(null)}
                  disabled={isDeletingTenant}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  className="tenant-delete-confirm"
                  onClick={() => void deleteInactiveTenant()}
                  disabled={isDeletingTenant}
                >
                  <i className="fa-solid fa-trash"></i>
                  {isDeletingTenant ? 'Deleting…' : 'Delete permanently'}
                </button>
              </div>
            </section>
          </div>
        )}
      </section>
    </div>
  );
}
