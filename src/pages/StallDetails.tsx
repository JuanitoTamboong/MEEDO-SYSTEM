import React, { useEffect, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { supabase } from '../supabase/lib/supabase';
import { recordAuditLog } from '../supabase/lib/audit';
import { calculateRentalObligation, getRentalCoverageEndDate } from '../lib/finance';
import { Pagination } from '../components/Pagination';
import { usePaginatedItems } from '../lib/usePaginatedItems';
import '../css/stall-details.css';

function formatCoveragePeriod(
  startMonthCovered: string,
  registrationDate: string,
  endMonthCovered = startMonthCovered,
  includeStartYear = false
) {
  const [startYear, startMonth, startCoveredDay] = startMonthCovered
    .replace('-partial', '')
    .slice(0, 10)
    .split('-')
    .map(Number);
  const [endYear, endMonth, endCoveredDay] = endMonthCovered
    .replace('-partial', '')
    .slice(0, 10)
    .split('-')
    .map(Number);
  const registrationDay = Number(registrationDate.slice(8, 10));
  const startAnchor = registrationDay || startCoveredDay;
  const endAnchor = registrationDay || endCoveredDay;

  if (
    !startYear || startMonth < 1 || startMonth > 12 || startAnchor < 1 ||
    !endYear || endMonth < 1 || endMonth > 12 || endAnchor < 1
  ) {
    return '—';
  }

  const startDay = Math.min(startAnchor, new Date(startYear, startMonth, 0).getDate());
  const nextMonth = new Date(endYear, endMonth, 1);
  const endDay = Math.min(
    endAnchor,
    new Date(nextMonth.getFullYear(), nextMonth.getMonth() + 1, 0).getDate()
  );
  const startDate = new Date(startYear, startMonth - 1, startDay);
  const endDate = new Date(nextMonth.getFullYear(), nextMonth.getMonth(), endDay);
  const startOptions: Intl.DateTimeFormatOptions = includeStartYear
    ? { month: 'short', day: 'numeric', year: 'numeric' }
    : { month: 'short', day: 'numeric' };

  return `${startDate.toLocaleDateString('en-US', startOptions)} - ${endDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`;
}

export default function StallDetails() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  
  const rawStallNumber = searchParams.get('stall');
  const stallNumber = rawStallNumber ? decodeURIComponent(rawStallNumber) : null;

  const [userRole, setUserRole] = useState<string | null>(null);
  const [stall, setStall] = useState<any>(null);
  const [tenant, setTenant] = useState<any>(null);
  const [currentPayment, setCurrentPayment] = useState<any>(null);
  const [paymentHistory, setPaymentHistory] = useState<any[]>([]);
  const [totalOutstanding, setTotalOutstanding] = useState(0);
  const [unpaidBills, setUnpaidBills] = useState<any[]>([]);

  const [isLoading, setIsLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState('');

  const [vacateModalOpen, setVacateModalOpen] = useState(false);
  const [deletePaymentModalOpen, setDeletePaymentModalOpen] = useState(false);
  const [payBalanceModalOpen, setPayBalanceModalOpen] = useState(false);
  const [editReceiptModalOpen, setEditReceiptModalOpen] = useState(false);
  const [reverseModalOpen, setReverseModalOpen] = useState(false);
  const [reverseTransactionId, setReverseTransactionId] = useState<number | null>(null);
  const [reverseReason, setReverseReason] = useState('');

  const [selectedPaymentToDelete, setSelectedPaymentToDelete] = useState<any>(null);
  const [editingPayment, setEditingPayment] = useState<any>(null);
  const [isDeleting, setIsDeleting] = useState(false);
  const [isActionLoading, setIsActionLoading] = useState(false);

  const [payMonths, setPayMonths] = useState(1);
  const [orNumber, setOrNumber] = useState('');
  const [editOrNumber, setEditOrNumber] = useState('');

  const [showSuccessPopup, setShowSuccessPopup] = useState(false);
  const [successMessage, setSuccessMessage] = useState('');
  const [isVacateSuccess, setIsVacateSuccess] = useState(false);

  const [showPermissionPopup, setShowPermissionPopup] = useState(false);
  const [permissionMessage, setPermissionMessage] = useState('');

  useEffect(() => {
    async function getUserRole() {
      const { data: { user } } = await supabase.auth.getUser();
      setUserRole(user?.user_metadata?.role || 'Treasury');
    }
    getUserRole();
  }, []);

  useEffect(() => {
    if (!stallNumber) {
      setErrorMsg("No stall specified. Please select a stall from the directory.");
      setIsLoading(false);
      return;
    }
    fetchData();
  }, [stallNumber]);

  async function fetchData() {
    setIsLoading(true);
    setErrorMsg('');

    try {
      const { data: stallData, error: stallError } = await supabase
        .from('stalls').select('*').eq('stall_number', stallNumber).single();

      if (stallError || !stallData) throw new Error("Stall not found.");

      let sectionData = null;
      if (stallData.section_id) {
        const { data: secData } = await supabase.from('sections').select('section_name, icon_class').eq('id', stallData.section_id).single();
        sectionData = secData;
      }
      setStall({ ...stallData, sections: sectionData });

      let activeTenant = null;
      if (stallData.status === 'Occupied') {
        const { data: tenantData } = await supabase.from('tenants').select('*').eq('stall_id', stallData.id).eq('status', 'active').order('created_at', { ascending: false }).limit(1).maybeSingle();
        if (tenantData) {
          activeTenant = tenantData;
          setTenant(tenantData);
        }
      }

      const { data: historyData } = await supabase
        .from('payments')
        .select('*')
        .eq('stall_id', stallData.id)
        .order('month_covered', { ascending: true });

      if (historyData) {
        const unpaid = historyData.filter((p: any) => p.status !== 'Paid');
        const paid = historyData.filter((p: any) => p.status === 'Paid');

        const processedUnpaid = unpaid.map((bill: any) => {
          const graceDays = bill.grace_period_days || 3;
          const coverageEndDate = getRentalCoverageEndDate(bill.due_date);
          const obligation = calculateRentalObligation(
            bill.amount,
            bill.amount_paid,
            coverageEndDate,
            graceDays
          );
          const newStatus = obligation.overdueDays > 0 ? 'Overdue' : 'Pending';

          return {
            ...bill,
            status: newStatus,
            penalty: obligation.penalty,
            total_due: Number(bill.amount) + obligation.penalty,
            amount_paid: Number(bill.amount_paid) || 0,
            remaining: obligation.totalDue
          };
        });

        const outstanding = processedUnpaid.filter(b => b.remaining > 0);

        const unpaidTotal = outstanding.reduce((sum, p) => sum + Number(p.remaining), 0);
        setTotalOutstanding(unpaidTotal);
        setUnpaidBills(outstanding);

        const nextPending = outstanding.find((p: any) => p.status === 'Pending' || p.status === 'Overdue');
        const latestPaid = [...paid].reverse()[0];

        if (nextPending) {
          setCurrentPayment(nextPending);
        } else if (latestPaid) {
          const fixedDay = activeTenant?.registration_date ? new Date(activeTenant.registration_date).getDate() : 15;
          
          let baseDate = latestPaid.month_covered ? new Date(latestPaid.month_covered) : new Date(latestPaid.due_date);
          baseDate.setDate(fixedDay);
          
          const nextDue = new Date(baseDate);
          nextDue.setMonth(nextDue.getMonth() + 1);

          setCurrentPayment({
            ...latestPaid,
            status: 'Paid',
            amount: stallData.monthly_rent,
            amount_paid: latestPaid.amount_paid ?? latestPaid.amount,
            month_covered: latestPaid.month_covered,
            due_date: nextDue.toISOString().split('T')[0]
          });
        } else {
          setCurrentPayment(null);
        }

        setPaymentHistory([...paid].reverse());

      } else {
        setPaymentHistory([]);
        setCurrentPayment(null);
        setTotalOutstanding(0);
        setUnpaidBills([]);
      }

    } catch (error: any) {
      setErrorMsg(error.message || "Failed to load stall details.");
    } finally {
      setIsLoading(false);
    }
  }

  const groupedReceipts = (() => {
    const groups: Record<string, any> = {};
    for (const p of paymentHistory) {
      const key = p.receipt_number || `solo-${p.id}`;
      if (!groups[key]) {
        groups[key] = {
          receipt_number: p.receipt_number || null,
          payment_date: p.payment_date,
          ids: [],
          months: [],
          total: 0,
          penaltyTotal: 0,
          status: p.status,
          payment_transaction_id: p.payment_transaction_id
        };
      }
      groups[key].ids.push(p.id);
      groups[key].months.push(p.month_covered);
      groups[key].total += Number(p.amount_paid ?? p.amount);
      groups[key].penaltyTotal += Number(p.penalty) || 0;
    }
    return Object.values(groups);
  })();
  const paginatedUnpaidBills = usePaginatedItems(unpaidBills, String(stallNumber ?? 'none'));
  const paginatedReceipts = usePaginatedItems(groupedReceipts, String(stallNumber ?? 'none'));

  const handleVacate = async () => {
    if (!stall || !tenant) return;

    if (userRole !== 'Administrator' && userRole !== 'Meedo Personnel') {
      setVacateModalOpen(false);
      setPermissionMessage("Only Administrators and Meedo Personnel can vacate a stall.");
      setShowPermissionPopup(true);
      return;
    }

    setIsDeleting(true);

    try {
      await supabase.from('contracts').update({ status: 'Terminated' }).eq('tenant_id', tenant.id).eq('stall_id', stall.id);
      await supabase.from('tenants').update({ status: 'inactive', stall_id: null }).eq('id', tenant.id);
      await supabase.from('stalls').update({ status: 'Vacant', tenant_name: null }).eq('id', stall.id);

      await recordAuditLog('Vacate Stall', `Vacated stall '${stall.stall_number}' and deactivated tenant '${tenant.full_name}' while preserving financial history.`, 'Stall', stall.id);

      setVacateModalOpen(false);
      setIsVacateSuccess(true);
      setSuccessMessage(`Tenant '${tenant.full_name}' and all their records have been successfully deleted.`);
      setShowSuccessPopup(true);

    } catch (error: any) {
      alert("Error vacating and deleting: " + error.message);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleReversePayment = async () => {
    if (!reverseTransactionId) return;
    if (!reverseReason.trim()) {
      alert('A reversal reason is required.');
      return;
    }
    if (userRole !== 'Administrator' && userRole !== 'Treasury') {
      alert('Only Administrators or Treasury personnel may reverse payments.');
      return;
    }
    setIsActionLoading(true);
    try {
      const { error } = await supabase.rpc('reverse_confirmed_payment', {
        p_transaction_id: reverseTransactionId,
        p_reason: reverseReason.trim()
      });
      if (error) throw error;
      await recordAuditLog(
        'Reverse Confirmed Payment',
        `Reversed payment transaction #${reverseTransactionId}. Reason: ${reverseReason.trim()}`,
        'Payment',
        reverseTransactionId
      );
      setReverseModalOpen(false);
      setReverseReason('');
      setReverseTransactionId(null);
      setSuccessMessage('The confirmed payment transaction was reversed and preserved in audit history.');
      setIsVacateSuccess(false);
      setShowSuccessPopup(true);
      fetchData();
    } catch (error: any) {
      alert(error.message || 'Failed to reverse payment.');
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleDeletePayment = async () => {
    if (!selectedPaymentToDelete) return;
    if (selectedPaymentToDelete.status === 'Paid') {
      alert('Completed and Treasury-confirmed payments cannot be deleted.');
      setDeletePaymentModalOpen(false);
      setSelectedPaymentToDelete(null);
      return;
    }
    setIsDeleting(true);

    try {
      await supabase.from('payments').delete().eq('id', selectedPaymentToDelete.id);

      await recordAuditLog(
        'Delete Payment',
        `Deleted payment record for ${new Date(selectedPaymentToDelete.month_covered).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}.`,
        'Payment',
        selectedPaymentToDelete.id
      );

      setSuccessMessage(`Payment for ${new Date(selectedPaymentToDelete.month_covered).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })} has been deleted.`);
      setIsVacateSuccess(false);
      setShowSuccessPopup(true);

      setDeletePaymentModalOpen(false);
      setSelectedPaymentToDelete(null);

      fetchData();

    } catch (err: any) {
      alert("Error deleting payment: " + err.message);
    } finally {
      setIsDeleting(false);
    }
  };

  const handleEditReceipt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingPayment) return;
    if (editingPayment.status === 'Paid') {
      setPermissionMessage('Completed payment records are read-only. Use an authorized reversal or correction process.');
      setShowPermissionPopup(true);
      setEditReceiptModalOpen(false);
      setEditingPayment(null);
      return;
    }

    const trimmedOr = editOrNumber.trim();
    if (!trimmedOr || !/^\d+$/.test(trimmedOr)) {
      setPermissionMessage("Receipt number must contain numbers only.");
      setShowPermissionPopup(true);
      return;
    }

    setIsActionLoading(true);
    try {
      const { data: existingOr } = await supabase
        .from('payments')
        .select('stall_id')
        .eq('receipt_number', trimmedOr)
        .neq('stall_id', stall.id)
        .limit(1);

      if (existingOr && existingOr.length > 0) {
        setPermissionMessage(`Receipt number ${trimmedOr} is already used by another tenant. Please enter a unique OR.`);
        setShowPermissionPopup(true);
        setIsActionLoading(false);
        return;
      }

      if (editingPayment.ids && editingPayment.ids.length > 1) {
        const { error } = await supabase
          .from('payments')
          .update({ receipt_number: trimmedOr })
          .eq('stall_id', stall.id)
          .eq('receipt_number', editingPayment.receipt_number || '');
        if (error) throw error;
      } else {
        const paymentId = editingPayment.id || (editingPayment.ids && editingPayment.ids[0]);
        if (!paymentId) throw new Error("Payment ID is missing.");

        const { error } = await supabase
          .from('payments')
          .update({ receipt_number: trimmedOr })
          .eq('id', paymentId);
        if (error) throw error;
      }

      await recordAuditLog(
        'Edit Receipt Number',
        `Changed receipt number from ${editingPayment.receipt_number || 'Blank'} to ${trimmedOr} for tenant ${tenant?.full_name}.`,
        'Payment',
        editingPayment.id || (editingPayment.ids && editingPayment.ids[0])
      );

      setEditReceiptModalOpen(false);
      setEditingPayment(null);
      setSuccessMessage(`Receipt number successfully updated to ${trimmedOr}.`);
      setIsVacateSuccess(false);
      setShowSuccessPopup(true);
      fetchData();

    } catch (err: any) {
      alert("Error updating receipt: " + err.message);
    } finally {
      setIsActionLoading(false);
    }
  };

  const handlePayBalance = async () => {
    if (!stall) return;

    const trimmedOr = orNumber.trim();
    if (!trimmedOr) {
      setErrorMsg("Please enter the Official Receipt number.");
      return;
    }
    if (!/^\d+$/.test(trimmedOr)) {
      setErrorMsg("Receipt number must contain numbers only (e.g., 000851).");
      return;
    }

    const billsToPay = unpaidBills
      .filter(b => !String(b.month_covered).includes('-partial'))
      .slice(0, payMonths);

    if (billsToPay.length === 0) {
      alert("No bills to pay.");
      return;
    }

    const amountToPay = billsToPay.reduce((sum, b) => sum + Number(b.remaining), 0);

    if (amountToPay <= 0) {
      alert("Invalid payment amount.");
      return;
    }

    setIsActionLoading(true);
    try {
      const { data: existingOr } = await supabase
        .from('payments')
        .select('stall_id')
        .eq('receipt_number', trimmedOr)
        .neq('stall_id', stall.id)
        .limit(1);

      if (existingOr && existingOr.length > 0) {
        alert(`Receipt number ${trimmedOr} is already used by another tenant. Please enter a unique OR.`);
        setIsActionLoading(false);
        return;
      }

      const { error: confirmError } = await supabase.rpc('confirm_rent_payment', {
        p_payment_ids: billsToPay.map((bill: any) => bill.id),
        p_receipt_number: trimmedOr
      });
      if (confirmError) throw confirmError;

      await recordAuditLog(
        'Pay Balance',
        `Paid for ${billsToPay.length} month(s) (₱${amountToPay.toLocaleString(undefined, { minimumFractionDigits: 2 })}) towards balance for ${tenant?.full_name} (OR #${trimmedOr}).`,
        'Stall',
        stall.id
      );

      setPayBalanceModalOpen(false);
      setOrNumber('');
      setSuccessMessage(`Payment for ${billsToPay.length} month(s) (₱${amountToPay.toLocaleString(undefined, { minimumFractionDigits: 2 })}) recorded successfully.`);
      setIsVacateSuccess(false);
      setShowSuccessPopup(true);

      fetchData();
    } catch (err: any) {
      alert("Error processing payment: " + err.message);
    } finally {
      setIsActionLoading(false);
    }
  };

  const handleCloseSuccessPopup = () => {
    setShowSuccessPopup(false);
    if (isVacateSuccess) {
      navigate('/stall-monitoring');
    }
  };

  const handleEditTenantClick = () => {
    if (userRole === 'Administrator' || userRole === 'Meedo Personnel') {
      navigate(`/edit-tenant?id=${tenant?.id}`);
    } else {
      setPermissionMessage("Only Administrators and Meedo Personnel can edit tenant details.");
      setShowPermissionPopup(true);
    }
  };

  const handleVacateClick = () => {
    if (userRole === 'Administrator' || userRole === 'Meedo Personnel') {
      setVacateModalOpen(true);
    } else {
      setPermissionMessage("Only Administrators and Meedo Personnel can vacate a stall.");
      setShowPermissionPopup(true);
    }
  };

  const handleAssignTenantClick = () => {
    if (userRole === 'Administrator' || userRole === 'Meedo Personnel') {
      navigate(`/register-tenant?stall=${stall.stall_number}`);
    } else {
      setPermissionMessage("Only Administrators and Meedo Personnel can assign tenants.");
      setShowPermissionPopup(true);
    }
  };

  const handlePayBalanceClick = () => {
    if (userRole === 'Administrator' || userRole === 'Meedo Personnel' || userRole === 'Treasury') {
      setPayMonths(1);
      setOrNumber('');
      setPayBalanceModalOpen(true);
    } else {
      setPermissionMessage("Only Administrators, Meedo Personnel, and Treasury can record payments.");
      setShowPermissionPopup(true);
    }
  };

  if (isLoading || userRole === null) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '100vh', width: '100%', background: '#f8fafc' }}>
        <div style={{ width: '48px', height: '48px', border: '4px solid #e2e8f0', borderTop: '4px solid #3b82f6', borderRadius: '50%', animation: 'spin 1s linear infinite' }}></div>
        <p style={{ marginTop: '20px', color: '#64748b', fontSize: '15px', fontWeight: 500 }}>Loading stall details...</p>
        <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  if (errorMsg || !stall) {
    return (
      <div className="content-wrapper">
        <div className="alert alert-error" style={{ marginTop: '20px' }}><i className="fa-solid fa-triangle-exclamation"></i> {errorMsg || "Stall not found."}</div>
        <Link to="/stall-monitoring" className="btn-secondary" style={{ marginTop: '10px' }}><i className="fa-solid fa-arrow-left"></i> Back to Directory</Link>
      </div>
    );
  }

  const paymentStatus = currentPayment?.status || 'Unpaid';
  const statusClass = paymentStatus.toLowerCase() === 'overdue' ? 'overdue' : (paymentStatus.toLowerCase() === 'paid' ? 'paid' : 'unpaid');
  const today = new Date();
  const currentMonthKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  const isCurrentMonthPaid = paymentHistory.some((payment: any) =>
    payment.status === 'Paid'
    && String(payment.month_covered || '').replace('-partial', '').slice(0, 7) === currentMonthKey
  );

  const fixedDay = tenant?.registration_date ? new Date(tenant.registration_date).getDate() : (currentPayment?.due_date ? new Date(currentPayment.due_date).getDate() : 1);
  const suffix = ['th', 'st', 'nd', 'rd'][(fixedDay % 10 > 3 ? 0 : (fixedDay % 100 - fixedDay % 10 != 10 ? fixedDay % 10 : 0))] || 'th';
  const billingCycleText = `${fixedDay}${suffix} of the month`;

  const payableBills = unpaidBills.filter(b => !String(b.month_covered).includes('-partial'));
  const maxMonthsCanPay = Math.max(1, payableBills.length);

  const selectedBills = payableBills.slice(0, payMonths);
  const displayAmountToPay = selectedBills.reduce((sum, b) => sum + Number(b.remaining), 0);

  return (
    <div className="content-wrapper">
      <div className="page-header">
        <div>
          <h1>Stall Details</h1>
          <p>View tenant information, payment status, and history.</p>
        </div>
        <div className="header-tools">
          <Link to="/stall-monitoring" className="btn-secondary"><i className="fa-solid fa-arrow-left"></i> Back to Directory</Link>
        </div>
      </div>

      <div className="details-grid">
        <div className="data-panel">
          <div className="data-header" style={{ borderBottom: 'none', paddingBottom: 0 }}>
            <div>
              <h2 style={{ fontSize: '24px', marginBottom: '4px' }}>{stall.stall_number}</h2>
              <span className={`status-badge ${stall.status.toLowerCase()}`}>{stall.status}</span>
            </div>
          </div>
          <div className="panel-body" style={{ padding: '24px' }}>
            <div className="info-row"><span className="info-label">Section</span><span className="info-value"><i className={`fa-solid ${stall.sections?.icon_class || 'fa-store'}`}></i> {stall.sections?.section_name || 'Unassigned'}</span></div>
            <div className="info-row"><span className="info-label">Stall Area</span><span className="info-value">{Number(stall.area_sqm || 0) > 0 ? `${Number(stall.area_sqm).toLocaleString()} sqm` : '—'}</span></div>
            <div className="info-row"><span className="info-label">Monthly Rent</span><span className="info-value" style={{ fontWeight: 600, color: '#0f172a' }}>₱{Number(stall.monthly_rent).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span></div>
            <div className="info-row"><span className="info-label">Current Tenant</span><span className="info-value">{tenant ? tenant.full_name : <span style={{ color: '#94a3b8', fontStyle: 'italic' }}>None assigned</span>}</span></div>
            <div className="info-row"><span className="info-label">Business Name</span><span className="info-value">{tenant?.business_name || '—'}</span></div>
            <div className="info-row"><span className="info-label">Contact Number</span><span className="info-value">{tenant?.contact_number || '—'}</span></div>
            <div className="info-row"><span className="info-label">Date Occupied</span><span className="info-value">{tenant?.registration_date ? new Date(tenant.registration_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}</span></div>
          </div>
        </div>

        <div className="data-panel">
          <div className="data-header">
            <h2>Payment Status</h2>
            <span className={`status-badge ${statusClass}`}>{paymentStatus}</span>
          </div>
          <div className="panel-body" style={{ padding: '24px' }}>
            <div className="info-row">
              <span className="info-label">Monthly Due Date</span>
              <span className="info-value">{billingCycleText}</span>
            </div>
            <div className="info-row">
              <span className="info-label">Payment Covers</span>
              <span className="info-value">
                {unpaidBills.length > 1 
                  ? `Multiple Months (${unpaidBills.length})`
                  : (unpaidBills.length === 1 
                    ? new Date(String(unpaidBills[0].month_covered).replace('-partial', '')).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
                    : (currentPayment?.month_covered
                      ? new Date(String(currentPayment.month_covered).replace('-partial', '')).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
                      : new Date().toLocaleDateString('en-US', { month: 'long', year: 'numeric' })))}
              </span>
            </div>

            {currentPayment ? (
              <>
                <div className="info-row">
                  <span className="info-label">{currentPayment.status === 'Paid' ? 'Amount Paid' : 'Amount Due'}</span>
                  <span className="info-value" style={{ fontWeight: 600 }}>
                    ₱{Number(
                      currentPayment.status === 'Paid'
                        ? (currentPayment.amount_paid ?? currentPayment.amount)
                        : (currentPayment.remaining ?? currentPayment.total_due ?? currentPayment.amount)
                    ).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </span>
                </div>
                <div className="info-row">
                  <span className="info-label">Next Due Date</span>
                  <span className="info-value">
                    {unpaidBills.length > 0 
                      ? new Date(unpaidBills[0].due_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
                      : new Date(currentPayment.due_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                  </span>
                </div>
                {currentPayment.payment_date && (
                  <div className="info-row">
                    <span className="info-label">Date Paid</span>
                    <span className="info-value">
                      {new Date(currentPayment.payment_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}
                    </span>
                  </div>
                )}
                {currentPayment.status === 'Paid' && currentPayment.receipt_number && (
                  <div className="info-row">
                    <span className="info-label">Receipt #</span>
                    <span className="info-value" style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      {currentPayment.receipt_number}
                      <button
                        className="btn-action"
                        title="Print Receipt"
                        onClick={() => navigate(`/receipt?id=${currentPayment.id}`)}
                        style={{ color: '#3b82f6' }}
                      >
                        <i className="fa-solid fa-print"></i>
                      </button>
                    </span>
                  </div>
                )}
              </>
            ) : (
              <div className="info-row">
                <span className="info-label">Amount Due</span>
                <span className="info-value" style={{ fontWeight: 600 }}>
                  ₱{Number(stall.monthly_rent).toLocaleString(undefined, { minimumFractionDigits: 2 })}
                </span>
              </div>
            )}
          </div>
        </div>
      </div>

      {tenant && (
        <div className="data-panel tenant-information-panel" style={{ marginBottom: '24px' }}>
          <div className="data-header"><h2>Tenant Information</h2></div>
          <div className="panel-body" style={{ padding: '24px' }}>
            <div className="grid-2-col">
              <div className="info-row"><span className="info-label">Full Name</span><span className="info-value"><strong>{tenant.full_name}</strong></span></div>
              <div className="info-row"><span className="info-label">Date of Birth</span><span className="info-value">{tenant.date_of_birth ? new Date(tenant.date_of_birth).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}</span></div>
              <div className="info-row"><span className="info-label">Contact Number</span><span className="info-value">{tenant.contact_number || '—'}</span></div>
              <div className="info-row"><span className="info-label">Business Name</span><span className="info-value">{tenant.business_name || '—'}</span></div>
              <div className="info-row"><span className="info-label">Address</span><span className="info-value">{[tenant.street, tenant.barangay, tenant.city].filter(Boolean).join(', ') || '—'}</span></div>
              <div className="info-row"><span className="info-label">Status</span><span className="info-value"><span className={`status-badge ${tenant.status}`}>{tenant.status}</span></span></div>
            </div>
          </div>
        </div>
      )}

      {unpaidBills.length > 0 && (
        <div className="data-panel" style={{ marginBottom: '24px' }}>
          <div className="data-header">
            <h2><i className="fa-solid fa-circle-exclamation" style={{ marginRight: '8px', color: '#dc2626' }}></i>Unpaid Balances</h2>
            <span className="badge-count" style={{ background: '#fef2f2', color: '#dc2626', borderColor: '#fecaca' }}>
              Total: ₱{totalOutstanding.toLocaleString(undefined, { minimumFractionDigits: 2 })}
            </span>
          </div>
          <div className="table-responsive">
            <table>
              <thead>
                <tr>
                  <th>No.</th>
                  <th>Month Covered</th>
                  <th>Coverage Period</th>
                  <th>Amount</th>
                  <th>Paid</th>
                  <th>Status</th>
                  <th>Penalty</th>
                  <th>Balance</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {paginatedUnpaidBills.items.map((bill, index) => {
                  let coverageDisplay = '—';
                  if (bill.month_covered && tenant?.registration_date) {
                    coverageDisplay = formatCoveragePeriod(
                      String(bill.month_covered),
                      tenant.registration_date
                    );
                  }

                  return (
                    <tr key={bill.id}>
                      <td>{(paginatedUnpaidBills.currentPage - 1) * paginatedUnpaidBills.pageSize + index + 1}</td>
                      <td><strong>{new Date(String(bill.month_covered).replace('-partial', '')).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}{String(bill.month_covered).includes('-partial') && <span style={{ color: '#f59e0b', marginLeft: '6px', fontSize: '11px' }}>(partial)</span>}</strong></td>
                      <td style={{ color: '#64748b', fontSize: '12px' }}>{coverageDisplay}</td>
                      <td>₱{Number(bill.amount).toLocaleString(undefined, { minimumFractionDigits: 2 })}</td>
                      <td style={{ color: bill.amount_paid > 0 ? '#059669' : 'inherit', fontWeight: bill.amount_paid > 0 ? 600 : 400 }}>
                        {bill.amount_paid > 0 ? `₱${Number(bill.amount_paid).toLocaleString(undefined, { minimumFractionDigits: 2 })}` : '—'}
                      </td>
                      <td><span className={`status-badge ${bill.status.toLowerCase()}`}>{bill.status}</span></td>
                      <td style={{ color: bill.penalty > 0 ? '#dc2626' : 'inherit' }}>
                        {bill.penalty > 0 ? `+ ₱${Number(bill.penalty).toLocaleString(undefined, { minimumFractionDigits: 2 })}` : '—'}
                      </td>
                      <td><strong style={{ color: '#dc2626' }}>₱{Number(bill.remaining).toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong></td>
                      <td>
                        <div style={{ display: 'flex', gap: '6px', justifyContent: 'center' }}>
                          {bill.status === 'Overdue' ? (
                            <button className="btn-action" title="Send Overdue Notice" onClick={() => navigate(`/send-notice?payment=${bill.id}`)} style={{ color: '#dc2626', borderColor: '#fecaca', background: '#fef2f2' }}>
                              <i className="fa-solid fa-bell"></i>
                            </button>
                          ) : (
                            <button className="btn-action" title="Send Reminder" onClick={() => navigate(`/send-reminder?stall=${stall.id}`)} style={{ color: '#f59e0b', borderColor: '#fde68a', background: '#fffbeb' }}>
                              <i className="fa-solid fa-envelope"></i>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={paginatedUnpaidBills.currentPage}
            pageCount={paginatedUnpaidBills.pageCount}
            pageSize={paginatedUnpaidBills.pageSize}
            totalItems={unpaidBills.length}
            onPageChange={paginatedUnpaidBills.setPage}
          />
        </div>
      )}

      {groupedReceipts.length > 0 && (
        <div className="data-panel">
          <div className="data-header"><h2>Payment History</h2></div>
          <div className="table-responsive">
            <table>
              <thead>
                <tr>
                  <th>No.</th>
                  <th>Date Paid</th>
                  <th>Amount Paid</th>
                  <th>Receipt #</th>
                  <th>Coverage Period</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {paginatedReceipts.items.map((group: any, index: number) => {
                  const rowsBeforeGroup = groupedReceipts
                    .slice(0, (paginatedReceipts.currentPage - 1) * paginatedReceipts.pageSize + index)
                    .reduce((count, previousGroup: any) => {
                      const previousPayments = previousGroup.ids
                        .map((id: number) => paymentHistory.find((payment: any) => payment.id === id))
                        .filter((payment: any) => payment).length;
                      return count + 1 + (previousPayments > 1 ? previousPayments : 0);
                    }, 0);
                  const rowNumber = rowsBeforeGroup + 1;
                  const key = group.receipt_number || `solo-${group.ids[0]}`;
                  const groupPayments = group.ids
                    .map((id: number) => paymentHistory.find((payment: any) => payment.id === id))
                    .filter((payment: any) => payment)
                    .sort((a: any, b: any) =>
                      String(a.month_covered || '').replace('-partial', '')
                        .localeCompare(String(b.month_covered || '').replace('-partial', ''))
                    );
                  
                  let groupCoverageDisplay = '—';
                  if (groupPayments.length > 0 && tenant?.registration_date) {
                    const coveredMonths = groupPayments.map((payment: any) => String(payment.month_covered));
                    groupCoverageDisplay = formatCoveragePeriod(
                      coveredMonths[0],
                      tenant.registration_date,
                      coveredMonths[coveredMonths.length - 1],
                      coveredMonths.length > 1
                    );
                  }

                  return (
                    <React.Fragment key={key}>
                      <tr>
                        <td>{rowNumber}</td>
                        <td>{group.payment_date ? new Date(group.payment_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}</td>
                        <td>
                          <strong>₱{Number(group.total).toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong>
                          {group.penaltyTotal > 0 && (
                            <div style={{ color: '#dc2626', fontSize: '11px', marginTop: '2px' }}>
                              (incl. ₱{Number(group.penaltyTotal).toLocaleString(undefined, { minimumFractionDigits: 2 })} penalty)
                            </div>
                          )}
                        </td>
                        <td>{group.receipt_number || '—'}</td>
                        <td>{groupCoverageDisplay}</td>
                        <td><span className={`status-badge ${group.status?.toLowerCase() || 'paid'}`}>{group.status || 'Paid'}</span></td>
                        <td>
                          <div style={{ display: 'flex', gap: '8px', justifyContent: 'center' }}>
                            <button className="btn-action" title="Print Receipt" onClick={() => navigate(group.ids.length > 1 ? `/receipt?ids=${group.ids.join(',')}` : `/receipt?id=${group.ids[0]}`)} style={{ color: '#3b82f6' }}>
                              <i className="fa-solid fa-print"></i>
                            </button>
                            {group.status === 'Paid' && group.payment_transaction_id && (userRole === 'Administrator' || userRole === 'Treasury') && (
                              <button className="btn-action danger" title="Authorized Reversal" onClick={() => { setReverseTransactionId(group.payment_transaction_id); setReverseReason(''); setReverseModalOpen(true); }}>
                                <i className="fa-solid fa-arrow-rotate-left"></i>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>

                      {groupPayments.length > 1 && (
                        groupPayments.map((p: any, paymentIndex: number) => {
                          
                          let individualCoverageDisplay = '—';
                          if (p.month_covered && tenant?.registration_date) {
                            individualCoverageDisplay = formatCoveragePeriod(
                              String(p.month_covered),
                              tenant.registration_date
                            );
                          }

                          const paidDisplay = Number(p.amount_paid ?? p.amount);
                          const penaltyDisplay = Number(p.penalty) || 0;

                          return (
                            <tr key={`child-${p.id}`} style={{ background: '#f8fafc', fontSize: '12px' }}>
                              <td>{`${rowNumber}.${paymentIndex + 1}`}</td>
                              <td style={{ paddingLeft: '32px' }}>{p.payment_date ? new Date(p.payment_date).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' }) : '—'}</td>
                              <td>
                                <strong>₱{paidDisplay.toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong>
                                {penaltyDisplay > 0 && (
                                  <span style={{ color: '#dc2626', fontSize: '11px', marginLeft: '4px' }}>
                                    (incl. ₱{penaltyDisplay.toLocaleString(undefined, { minimumFractionDigits: 2 })} penalty)
                                  </span>
                                )}
                              </td>
                              <td>{p.receipt_number || '—'}</td>
                              <td>{individualCoverageDisplay}</td>
                              <td><span className={`status-badge ${p.status?.toLowerCase() || 'paid'}`}>{p.status || 'Paid'}</span></td>
                              <td>
                                <div style={{ display: 'flex', gap: '6px', justifyContent: 'center' }}>
                                  <button className="btn-action" title="Print this month" onClick={() => navigate(`/receipt?id=${p.id}`)} style={{ color: '#3b82f6' }}>
                                    <i className="fa-solid fa-print"></i>
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
          <Pagination
            currentPage={paginatedReceipts.currentPage}
            pageCount={paginatedReceipts.pageCount}
            pageSize={paginatedReceipts.pageSize}
            totalItems={groupedReceipts.length}
            onPageChange={paginatedReceipts.setPage}
          />
        </div>
      )}

      <div className="action-bar">
        {stall.status === 'Vacant' ? (
          <button onClick={handleAssignTenantClick} className="btn-primary">
            <i className="fa-solid fa-user-plus"></i> Assign Tenant
          </button>
        ) : (
          <>
            {totalOutstanding > 0 ? (
              <button onClick={handlePayBalanceClick} className="btn-primary" style={{ background: '#059669', borderColor: '#059669' }}>
                <i className="fa-solid fa-money-bill-wave"></i> Pay Balance
              </button>
            ) : isCurrentMonthPaid ? null : (
              <Link to={`/pay-rent?stall=${stall.id}`} className="btn-primary">
                <i className="fa-solid fa-money-bill-wave"></i> Record Rent Payment
              </Link>
            )}

            <button onClick={handleEditTenantClick} className="btn-secondary">
              <i className="fa-solid fa-pen"></i> Edit Tenant
            </button>
            <button onClick={handleVacateClick} className="btn-danger">
              <i className="fa-solid fa-user-slash"></i> Vacate Stall
            </button>
          </>
        )}
      </div>

      {vacateModalOpen && (
        <div className="modal-backdrop active" onClick={(e) => { if (e.target === e.currentTarget) setVacateModalOpen(false) }}>
          <div className="modal-box">
            <div className="modal-icon danger-icon"><i className="fa-solid fa-user-slash"></i></div>
            <h3>Vacate this stall?</h3>
            <p>This will deactivate the tenant and terminate the contract while preserving tenant and financial history.</p>
            <div className="modal-details">
              <div><strong>Stall:</strong> {stall.stall_number}</div>
              <div><strong>Tenant:</strong> {tenant?.full_name || 'Unknown'}</div>
            </div>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => setVacateModalOpen(false)} disabled={isDeleting}>Cancel</button>
              <button className="btn-danger" onClick={handleVacate} disabled={isDeleting}>
                {isDeleting ? 'Processing...' : 'Vacate Stall'}
              </button>
            </div>
          </div>
        </div>
      )}

      {deletePaymentModalOpen && selectedPaymentToDelete && (
        <div className="modal-backdrop active" onClick={(e) => { if (e.target === e.currentTarget) setDeletePaymentModalOpen(false) }}>
          <div className="modal-box">
            <div className="modal-icon danger-icon"><i className="fa-solid fa-trash"></i></div>
            <h3>Delete Payment Record?</h3>
            <p>Are you sure you want to delete this payment? This action cannot be undone.</p>
            <div className="modal-details">
              <div><strong>Month:</strong> {new Date(selectedPaymentToDelete.month_covered).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}</div>
              <div><strong>Amount:</strong> ₱{Number(selectedPaymentToDelete.amount_paid ?? selectedPaymentToDelete.amount).toLocaleString()}</div>
              <div><strong>Status:</strong> {selectedPaymentToDelete.status}</div>
            </div>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => setDeletePaymentModalOpen(false)} disabled={isDeleting}>Cancel</button>
              <button className="btn-danger" onClick={handleDeletePayment} disabled={isDeleting}>
                {isDeleting ? 'Deleting...' : 'Delete Payment'}
              </button>
            </div>
          </div>
        </div>
      )}

      {editReceiptModalOpen && editingPayment && (
        <div className="modal-backdrop active" onClick={(e) => { if (e.target === e.currentTarget) setEditReceiptModalOpen(false) }}>
          <div className="modal-box" style={{ maxWidth: '400px' }}>
            <div className="modal-icon info-icon"><i className="fa-solid fa-pen"></i></div>
            <h3>Edit Receipt Number</h3>
            <p>Update the Official Receipt (OR) number if you made a typo.</p>
            <form onSubmit={handleEditReceipt}>
              <div className="input-group" style={{ marginBottom: '20px', marginTop: '16px' }}>
                <label>Official Receipt No. <span style={{ color: '#dc2626' }}>*</span></label>
                <input type="text" value={editOrNumber} onChange={(e) => setEditOrNumber(e.target.value)} placeholder="e.g., 000851" autoComplete="off" maxLength={12} required style={{ padding: '12px', fontSize: '16px', borderRadius: '6px', border: '1px solid #cbd5e1' }} />
              </div>
              <div className="modal-actions">
                <button type="button" className="btn-cancel" onClick={() => setEditReceiptModalOpen(false)} disabled={isActionLoading}>Cancel</button>
                <button type="submit" className="btn-primary" disabled={isActionLoading || !editOrNumber.trim()}>
                  {isActionLoading ? 'Saving...' : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {payBalanceModalOpen && (
        <div className="modal-backdrop active" onClick={(e) => { if (e.target === e.currentTarget) setPayBalanceModalOpen(false) }}>
          <div className="modal-box" style={{ maxWidth: '450px', padding: '20px' }}>
            
            <div style={{ display: 'flex', alignItems: 'center', gap: '12px', marginBottom: '16px' }}>
              <div style={{ background: '#ecfdf5', color: '#059669', borderRadius: '50%', width: '40px', height: '40px', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                <i className="fa-solid fa-receipt" style={{ fontSize: '18px' }}></i>
              </div>
              <div>
                <h3 style={{ fontSize: '18px', margin: '0 0 2px 0', color: '#0f172a' }}>Record Payment</h3>
                <p style={{ margin: 0, fontSize: '13px', color: '#64748b' }}>Select the months to pay and enter the OR number.</p>
              </div>
            </div>

            <div style={{ background: '#f8fafc', border: '1px solid #e2e8f0', borderRadius: '8px', padding: '12px 16px', marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', fontSize: '13px' }}>
                <span style={{ color: '#64748b' }}>Tenant:</span>
                <strong style={{ color: '#0f172a' }}>{tenant?.full_name}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', fontSize: '13px' }}>
                <span style={{ color: '#64748b' }}>Stall:</span>
                <strong style={{ color: '#0f172a' }}>{stall.stall_number}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: '6px', fontSize: '13px' }}>
                <span style={{ color: '#64748b' }}>Base Rent:</span>
                <strong style={{ color: '#0f172a' }}>₱{Number(stall.monthly_rent).toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px dashed #cbd5e1', paddingTop: '8px', marginTop: '6px', fontSize: '13px' }}>
                <strong style={{ color: '#dc2626' }}>Total Balance:</strong>
                <strong style={{ color: '#dc2626' }}>₱{totalOutstanding.toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong>
              </div>
            </div>

            <div className="input-group" style={{ marginBottom: '16px' }}>
              <label style={{ fontWeight: 600, fontSize: '13px', color: '#334155', marginBottom: '6px', display: 'block' }}>Select Months to Pay</label>
              <select
                value={payMonths}
                onChange={(e) => setPayMonths(Number(e.target.value))}
                style={{
                  padding: '10px 12px',
                  fontSize: '14px',
                  borderRadius: '6px',
                  border: '1px solid #cbd5e1',
                  width: '100%',
                  backgroundColor: '#fff',
                  cursor: 'pointer',
                  outline: 'none',
                  appearance: 'auto'
                }}
              >
                {Array.from({ length: maxMonthsCanPay }, (_, i) => i + 1).map(m => {
                  const selected = payableBills.slice(0, m);
                  const rentTotal = selected.reduce((sum, b) => sum + Number(b.amount), 0);
                  const penaltyTotal = selected.reduce((sum, b) => sum + Number(b.penalty), 0);
                  const overallTotal = rentTotal + penaltyTotal;
                  
                  return (
                    <option key={m} value={m}>
                      {m} Month{m > 1 ? 's' : ''} — Total: ₱{overallTotal.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                    </option>
                  );
                })}
              </select>
            </div>

            <div style={{ background: '#f0fdf4', border: '1px solid #bbf7d0', borderRadius: '8px', padding: '12px 16px', marginBottom: '16px' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', marginBottom: '4px', color: '#14532d' }}>
                <span>Rent ({payMonths} month{payMonths > 1 ? 's' : ''}):</span>
                <span>₱{selectedBills.reduce((sum, b) => sum + Number(b.amount), 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
              </div>
              
              {selectedBills.reduce((sum, b) => sum + Number(b.penalty), 0) > 0 && (
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '13px', marginBottom: '4px', color: '#dc2626' }}>
                  <span>Penalties Included:</span>
                  <span>+ ₱{selectedBills.reduce((sum, b) => sum + Number(b.penalty), 0).toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                </div>
              )}

              <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px dashed #86efac', paddingTop: '8px', marginTop: '6px' }}>
                <strong style={{ fontSize: '14px', color: '#166534' }}>Total to Pay:</strong>
                <strong style={{ fontSize: '16px', color: '#166534' }}>₱{displayAmountToPay.toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong>
              </div>
            </div>

            <div className="input-group" style={{ marginBottom: '20px' }}>
              <label style={{ fontWeight: 600, fontSize: '13px', color: '#334155', marginBottom: '6px', display: 'block' }}>
                Official Receipt No. <span style={{ color: '#dc2626' }}>*</span>
              </label>
              <input
                type="text"
                value={orNumber}
                onChange={(e) => setOrNumber(e.target.value)}
                placeholder="e.g., 000851"
                autoComplete="off"
                maxLength={12}
                style={{ 
                  padding: '10px 12px', 
                  fontSize: '14px', 
                  borderRadius: '6px', 
                  border: '1px solid #cbd5e1',
                  width: '100%',
                  outline: 'none'
                }}
              />
            </div>

            <div style={{ display: 'flex', gap: '10px' }}>
              <button 
                type="button"
                className="btn-cancel" 
                onClick={() => setPayBalanceModalOpen(false)} 
                disabled={isActionLoading}
                style={{ flex: 1, padding: '10px', borderRadius: '6px', fontWeight: 600, fontSize: '14px' }}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary"
                style={{ 
                  background: '#059669', 
                  borderColor: '#059669', 
                  flex: 2, 
                  padding: '10px', 
                  borderRadius: '6px', 
                  fontWeight: 600,
                  fontSize: '14px',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: '6px'
                }}
                onClick={handlePayBalance}
                disabled={isActionLoading || maxMonthsCanPay === 0 || !orNumber.trim()}
              >
                {isActionLoading ? (
                  <>Processing...</>
                ) : (
                  <>
                    <i className="fa-solid fa-check-circle"></i>
                    Pay ₱{displayAmountToPay.toLocaleString(undefined, { minimumFractionDigits: 2 })}
                  </>
                )}
              </button>
            </div>
            
          </div>
        </div>
      )}

      {reverseModalOpen && (
        <div className="modal-backdrop active" onClick={(event) => { if (event.target === event.currentTarget) setReverseModalOpen(false) }}>
          <div className="modal-box" style={{ maxWidth: '440px' }}>
            <div className="modal-icon danger-icon"><i className="fa-solid fa-arrow-rotate-left"></i></div>
            <h3>Reverse Confirmed Payment</h3>
            <p>This authorized action reverses the Treasury transaction, restores unpaid obligations, and preserves the original audit trail.</p>
            <div className="input-group" style={{ margin: '16px 0 24px' }}>
              <label>Reversal Reason <span style={{ color: '#dc2626' }}>*</span></label>
              <textarea
                value={reverseReason}
                onChange={event => setReverseReason(event.target.value)}
                placeholder="Explain the reason for the correction"
                rows={4}
                style={{ width: '100%', padding: '10px', border: '1px solid #cbd5e1', borderRadius: '6px' }}
              />
            </div>
            <div className="modal-actions">
              <button className="btn-cancel" onClick={() => setReverseModalOpen(false)} disabled={isActionLoading}>Cancel</button>
              <button className="btn-danger" onClick={handleReversePayment} disabled={isActionLoading || !reverseReason.trim()}>
                {isActionLoading ? 'Reversing...' : 'Reverse Payment'}
              </button>
            </div>
          </div>
        </div>
      )}

      {showSuccessPopup && (
        <div className="modal-backdrop active" onClick={(e) => { if (e.target === e.currentTarget) handleCloseSuccessPopup() }}>
          <div className="modal-box" style={{ textAlign: 'center', maxWidth: '400px' }}>
            <div className="modal-icon info-icon" style={{ background: '#ecfdf5', color: '#059669', margin: '0 auto 16px', borderRadius: '50%', width: '56px', height: '56px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <i className="fa-solid fa-check" style={{ fontSize: '24px' }}></i>
            </div>
            <h3 style={{ fontSize: '20px', marginBottom: '8px' }}>Success</h3>
            <p style={{ fontSize: '15px', color: '#64748b', marginBottom: '24px' }}>{successMessage}</p>
            <div className="modal-actions">
              <button className="btn-primary" style={{ width: '100%', justifyContent: 'center' }} onClick={handleCloseSuccessPopup}>Okay</button>
            </div>
          </div>
        </div>
      )}

      {showPermissionPopup && (
        <div className="modal-backdrop active" onClick={(e) => { if (e.target === e.currentTarget) setShowPermissionPopup(false) }}>
          <div className="modal-box" style={{ textAlign: 'center', maxWidth: '400px' }}>
            <div className="modal-icon danger-icon" style={{ margin: '0 auto 16px', borderRadius: '50%', width: '56px', height: '56px', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <i className="fa-solid fa-lock" style={{ fontSize: '24px' }}></i>
            </div>
            <h3 style={{ fontSize: '20px', marginBottom: '8px' }}>Access Denied</h3>
            <p style={{ fontSize: '15px', color: '#64748b', marginBottom: '24px' }}>{permissionMessage}</p>
            <div className="modal-actions">
              <button className="btn-primary" style={{ width: '100%', justifyContent: 'center' }} onClick={() => setShowPermissionPopup(false)}>Okay</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}