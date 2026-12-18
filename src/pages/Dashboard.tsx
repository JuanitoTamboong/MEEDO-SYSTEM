import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { supabase } from '../supabase/lib/supabase';
import { getOverdueStallIds } from '../lib/finance';
import { getStallPaymentStatus } from '../lib/stall-payment-status';
import logo from '../assets/images/meedo-logo.png'; 
import '../css/dashboard.css';

export default function Dashboard() {
  const [overview, setOverview] = useState({
    stalls: 0, occupied: 0, vacant: 0, maintenance: 0, tenants: 0, inactiveTenants: 0,
    activeContracts: 0, processingContracts: 0, paid: 0, unpaid: 0,
    overdue: 0, collections: 0
  });
  const [stallCategorySummaries, setStallCategorySummaries] = useState<Array<{
    category: string;
    total: number;
    available: number;
    occupied: number;
    maintenance: number;
  }>>([]);
  const [isLoading, setIsLoading] = useState(true);

  const [userName, setUserName] = useState('Admin');

  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';

  useEffect(() => {
    async function getUser() {
      const { data: { user } } = await supabase.auth.getUser();
      if (user) {
        const name = user.user_metadata?.full_name || user.user_metadata?.role || user.email?.split('@')[0] || 'Admin';
        setUserName(name.charAt(0).toUpperCase() + name.slice(1));
      }
    }
    getUser();
  }, []);

  useEffect(() => {
    async function loadData() {
      setIsLoading(true);
      try {
        const [
          { data: stallsData },
          { data: sectionsData },
          { count: activeTenantCount },
          { count: inactiveTenantCount },
          { data: activeTenantsData },
          { data: contractsData },
          { data: paymentsData },
          { data: transactionsData }
        ] = await Promise.all([
          supabase.from('stalls').select('id, section_id, stall_number, status, tenant_name').order('stall_number'),
          supabase.from('sections').select('id, section_name'),
          supabase.from('tenants').select('id', { count: 'exact', head: true }).eq('status', 'active'),
          supabase.from('tenants').select('id', { count: 'exact', head: true }).eq('status', 'inactive'),
          supabase.from('tenants').select('id, stall_id, registration_date').eq('status', 'active'),
          supabase.from('contracts').select('status'),
          supabase.from('payments').select('id, status, amount, amount_paid, due_date, stall_id, month_covered, grace_period_days').order('due_date', { ascending: true }),
          supabase.from('payment_transactions').select('total_amount').eq('confirmation_status', 'Confirmed')
        ]);

        const stalls = stallsData || [];
        const sectionNames = new Map(
          (sectionsData || []).map(section => [section.id, section.section_name])
        );
        const payments = paymentsData || [];
        const contracts = contractsData || [];
        const occupied = stalls.filter(stall => stall.status === 'Occupied').length;
        const maintenance = stalls.filter(stall => stall.status === 'Under Maintenance').length;
        const vacant = stalls.filter(stall => stall.status === 'Vacant').length;
        const categorySummaries = new Map<string, {
          category: string;
          total: number;
          available: number;
          occupied: number;
          maintenance: number;
        }>();
        stalls.forEach(stall => {
          const category = sectionNames.get(stall.section_id) || 'Unassigned';
          const summary = categorySummaries.get(category) || {
            category,
            total: 0,
            available: 0,
            occupied: 0,
            maintenance: 0
          };
          summary.total += 1;
          if (stall.status === 'Vacant') summary.available += 1;
          if (stall.status === 'Occupied') summary.occupied += 1;
          if (stall.status === 'Under Maintenance') summary.maintenance += 1;
          categorySummaries.set(category, summary);
        });
        setStallCategorySummaries(
          [...categorySummaries.values()].sort((a, b) => a.category.localeCompare(b.category))
        );
        const today = new Date();
        today.setHours(0, 0, 0, 0);
        const accountStatuses = stalls.map(stall => {
          const activeTenant = (activeTenantsData || []).find(
            tenant => tenant.stall_id === stall.id
          );
          const stallPayments = payments.filter(payment => payment.stall_id === stall.id);
          return getStallPaymentStatus(stall.status, activeTenant, stallPayments, today);
        });
        const overdue = getOverdueStallIds(payments).size;
        const unpaid = accountStatuses.filter(status => status === 'Pending').length;
        const paid = accountStatuses.filter(status => status === 'Paid').length;
        const collections = (transactionsData || []).reduce(
          (sum, transaction) => sum + Number(transaction.total_amount || 0),
          0
        );

        setOverview({
          stalls: stalls.length,
          occupied,
          vacant,
          maintenance,
          tenants: activeTenantCount || 0,
          inactiveTenants: inactiveTenantCount || 0,
          activeContracts: contracts.filter(contract => contract.status === 'Active').length,
          processingContracts: contracts.filter(contract => contract.status === 'Processing' || contract.status === 'Pending').length,
          paid,
          unpaid,
          overdue,
          collections
        });

      } catch (error) {
        console.error("Error loading dashboard data:", error);
      } finally {
        setIsLoading(false);
      }
    }
    loadData();

    const dashboardChannel = supabase
      .channel('meedo-dashboard-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'stalls' }, loadData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'tenants' }, loadData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'contracts' }, loadData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payments' }, loadData)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'payment_transactions' }, loadData)
      .subscribe();

    return () => {
      void supabase.removeChannel(dashboardChannel);
    };
  }, []);

  if (isLoading) {
    return (
      <div className="content-wrapper" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '80vh' }}>
        <div style={{ width: '48px', height: '48px', border: '4px solid #e2e8f0', borderTop: '4px solid #3b82f6', borderRadius: '50%', animation: 'spin 1s linear infinite' }}></div>
        <p style={{ marginTop: '20px', color: '#64748b', fontSize: '15px', fontWeight: 500 }}>Loading MEEDO Command Center...</p>
        <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  return (
    <div className="content-wrapper">
      
      <div className="header">
        <div>
          <h1>{greeting}, {userName} 👋</h1>
          <p><i className="fa-regular fa-calendar"></i> {new Date().toLocaleDateString('en-PH', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}</p>
        </div>
      </div>

      <div className="home">
        
        <div className="overview-intro">
          <div>
            <span className="eyebrow">Odiongan Public Market</span>
            <h1>MEEDO Command Center</h1>
            <p>Monitor your stalls, tenants, and financial collections from one centralized dashboard.</p>
          </div>
          <img src={logo} alt="MEEDO Logo" />
        </div>

        <div className="dashboard-metric-groups">
          <section className="dashboard-metric-group" aria-labelledby="stall-overview-title">
            <h2 id="stall-overview-title" className="dashboard-group-title">Stall Overview</h2>
            <div className="metrics">
              <Link className="metric-card metric-primary" to="/stall-monitoring">
                <div className="metric-icon"><i className="fa-solid fa-shop"></i></div>
                <span><small>Total Stalls</small><strong>{overview.stalls}</strong><em>Across all market categories</em></span>
              </Link>
              <Link className="metric-card metric-primary" to="/stall-monitoring?status=Vacant">
                <div className="metric-icon"><i className="fa-solid fa-door-open"></i></div>
                <span><small>Available Stalls</small><strong>{overview.vacant}</strong><em>Ready for assignment</em></span>
              </Link>
              <Link className="metric-card metric-primary" to="/stall-monitoring?status=Occupied">
                <div className="metric-icon"><i className="fa-solid fa-store"></i></div>
                <span><small>Occupied Stalls</small><strong>{overview.occupied}</strong><em>Currently assigned</em></span>
              </Link>
              <Link className="metric-card metric-warning" to="/stall-monitoring?status=Under%20Maintenance">
                <div className="metric-icon"><i className="fa-solid fa-screwdriver-wrench"></i></div>
                <span><small>Under Maintenance</small><strong>{overview.maintenance}</strong><em>Temporarily unavailable</em></span>
              </Link>
            </div>
          </section>

          <section className="dashboard-metric-group" aria-labelledby="tenant-contract-title">
            <h2 id="tenant-contract-title" className="dashboard-group-title">Tenants &amp; Contracts</h2>
            <div className="metrics">
              <Link className="metric-card metric-success" to="/tenants?tenant=active">
                <div className="metric-icon"><i className="fa-solid fa-users"></i></div>
                <span><small>Active Tenants</small><strong>{overview.tenants}</strong><em>Currently registered</em></span>
              </Link>
              <Link className="metric-card metric-warning" to="/tenants?tenant=inactive">
                <div className="metric-icon"><i className="fa-solid fa-user-slash"></i></div>
                <span><small>Inactive Tenants</small><strong>{overview.inactiveTenants}</strong><em>Vacated or no longer active</em></span>
              </Link>
              <Link className="metric-card metric-primary" to="/contracts?status=Active">
                <div className="metric-icon"><i className="fa-solid fa-file-contract"></i></div>
                <span><small>Active Contracts</small><strong>{overview.activeContracts}</strong><em>Approved agreements</em></span>
              </Link>
              <Link className="metric-card metric-primary" to="/contracts?status=Processing">
                <div className="metric-icon"><i className="fa-solid fa-spinner"></i></div>
                <span><small>Contracts Under Processing</small><strong>{overview.processingContracts}</strong><em>Awaiting completion</em></span>
              </Link>
            </div>
          </section>

          <section className="dashboard-metric-group" aria-labelledby="rental-status-title">
            <h2 id="rental-status-title" className="dashboard-group-title">Rental Account Status</h2>
            <div className="metrics">
              <Link className="metric-card metric-success" to="/stall-monitoring?payment=Paid">
                <div className="metric-icon"><i className="fa-solid fa-receipt"></i></div>
                <span><small>Paid Accounts</small><strong>{overview.paid}</strong><em>Current rental obligations</em></span>
              </Link>
              <Link className="metric-card metric-primary" to="/stall-monitoring?payment=Unpaid">
                <div className="metric-icon"><i className="fa-solid fa-circle-dollar-to-slot"></i></div>
                <span><small>Unpaid Accounts</small><strong>{overview.unpaid}</strong><em>Not yet overdue</em></span>
              </Link>
              <Link className="metric-card metric-danger" to="/stall-monitoring?payment=Overdue">
                <div className="metric-icon"><i className="fa-solid fa-triangle-exclamation"></i></div>
                <span><small>Overdue Accounts</small><strong>{overview.overdue}</strong><em>Require attention</em></span>
              </Link>
              <Link className="metric-card metric-success" to="/financial-reports">
                <div className="metric-icon"><i className="fa-solid fa-peso-sign"></i></div>
                <span>
                  <small>Total Collections</small>
                  <strong>₱{overview.collections.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>
                  <em>Treasury-confirmed</em>
                </span>
              </Link>
            </div>
          </section>
        </div>

        <div className="overview-columns">
          
          <section className="overview-panel activity-panel">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">Stall Information</span>
                <h2>Categories &amp; Availability</h2>
              </div>
              <Link to="/stall-monitoring">View all <i className="fa-solid fa-arrow-right"></i></Link>
            </div>
            
            {stallCategorySummaries.length > 0 ? (
              <div className="stall-category-list">
                <div className="stall-category-header" aria-hidden="true">
                  <span>Category</span><span>Total</span><span>Available</span><span>Occupied</span><span>Maintenance</span>
                </div>
                {stallCategorySummaries.map(summary => (
                  <Link
                    key={summary.category}
                    className="stall-category-row"
                    to={`/stall-monitoring?section=${encodeURIComponent(summary.category)}`}
                    aria-label={`${summary.category}: ${summary.total} stalls, ${summary.available} available, ${summary.occupied} occupied, ${summary.maintenance} under maintenance`}
                  >
                    <strong>{summary.category}</strong>
                    <span>{summary.total}</span>
                    <span>{summary.available}</span>
                    <span>{summary.occupied}</span>
                    <span>{summary.maintenance}</span>
                  </Link>
                ))}
              </div>
            ) : (
              <p className="no-data">No stall categories available.</p>
            )}
          </section>

          <section className="overview-panel quick-panel">
            <div className="panel-heading">
              <div>
                <span className="eyebrow">Workspace</span>
                <h2>Quick Actions</h2>
              </div>
            </div>
            
            <Link className="quick-link" to="/manage-stalls">
              <div className="quick-link-icon" style={{ background: '#eff6ff', color: '#3b82f6' }}><i className="fa-solid fa-store"></i></div>
              <span>
                <strong>Manage Stalls</strong>
                <small>Organize sections and availability</small>
              </span>
              <i className="fa-solid fa-chevron-right" style={{ color: '#cbd5e1' }}></i>
            </Link>

            <Link className="quick-link" to="/register-tenant">
              <div className="quick-link-icon" style={{ background: '#eff6ff', color: '#3b82f6' }}><i className="fa-solid fa-user-plus"></i></div>
              <span>
                <strong>Register Tenant</strong>
                <small>Add a new market business</small>
              </span>
              <i className="fa-solid fa-chevron-right" style={{ color: '#cbd5e1' }}></i>
            </Link>

          </section>

        </div>
      </div>
    </div>
  );
}