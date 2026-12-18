import { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { supabase } from '../supabase/lib/supabase';
import { recordAuditLog } from '../supabase/lib/audit';
import { calculateRentalObligation, getRentalCoverageEndDate } from '../lib/finance';
import '../css/reminder.css';

interface OutstandingPayment {
  id: number;
  amount: number;
  amount_paid: number;
  due_date: string;
  grace_period_days: number | null;
}

interface StallRecord {
  stall_number: string;
}

interface TenantRecord {
  full_name: string | null;
}

export default function SendNotice() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const paymentId = searchParams.get('payment');

  const [outstandingPayments, setOutstandingPayments] = useState<OutstandingPayment[]>([]);
  const [stall, setStall] = useState<StallRecord | null>(null);
  const [tenant, setTenant] = useState<TenantRecord | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [fetchError, setFetchError] = useState('');
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');

  const fetchData = useCallback(async () => {
    if (!paymentId) return;
    try {
      // 1. Fetch Payment
      const { data: paymentData, error: paymentError } = await supabase
        .from('payments')
        .select('*')
        .eq('id', paymentId)
        .single();
      if (paymentError) throw paymentError;
      if (paymentData) {
        const { data: outstandingData, error: outstandingError } = await supabase
          .from('payments')
          .select('id, amount, amount_paid, due_date, grace_period_days')
          .eq('stall_id', paymentData.stall_id)
          .neq('status', 'Paid')
          .order('due_date', { ascending: true });
        if (outstandingError) throw outstandingError;
        setOutstandingPayments(outstandingData || []);

        // 2. Fetch Stall
        const { data: stallData, error: stallError } = await supabase
          .from('stalls')
          .select('*')
          .eq('id', paymentData.stall_id)
          .single();
        if (stallError) throw stallError;
        setStall(stallData);

        // 3. Fetch Active Tenant
        const { data: tenantData, error: tenantError } = await supabase
          .from('tenants')
          .select('*')
          .eq('stall_id', paymentData.stall_id)
          .eq('status', 'active')
          .maybeSingle();
        if (tenantError) throw tenantError;
        setTenant(tenantData);

        // 4. Audit Log
        await recordAuditLog('Prepare Overdue Notice', `Prepared an overdue notice for stall '${stallData?.stall_number}'.`, 'Payment', Number(paymentId));
      }
    } catch (err) {
      console.error(err);
      setFetchError(err instanceof Error ? err.message : 'An unexpected error occurred.');
    } finally {
      setIsLoading(false);
    }
  }, [paymentId]);

  useEffect(() => {
    if (!paymentId) {
      navigate('/stall-monitoring');
      return;
    }
    const loadNotice = async () => {
      await fetchData();
    };
    void loadNotice();
  }, [paymentId, navigate, fetchData]);

  const tenantName = tenant?.full_name || 'Valued Tenant';
  const stallNumber = stall?.stall_number || '';
  const outstandingItems = outstandingPayments.map((item) => {
    const coverageEndDate = getRentalCoverageEndDate(item.due_date);
    const obligation = calculateRentalObligation(
      item.amount,
      item.amount_paid,
      coverageEndDate,
      item.grace_period_days || 3
    );
    const coverageStartDate = new Date(`${item.due_date}T00:00:00`);
    const coveragePeriod = coverageEndDate && !Number.isNaN(coverageStartDate.getTime())
      ? `${coverageStartDate.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })} to ${coverageEndDate.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`
      : 'Unknown coverage period';

    return { coveragePeriod, ...obligation };
  });
  const amountDue = outstandingItems.reduce((sum, item) => sum + item.principal, 0);
  const penalty = outstandingItems.reduce((sum, item) => sum + item.penalty, 0);
  const totalDue = amountDue + penalty;
  const daysOverdue = Math.max(0, ...outstandingItems.map((item) => item.overdueDays));
  const periodLines = outstandingItems.map((item) =>
    `- ${item.coveragePeriod}: PHP ${item.principal.toLocaleString(undefined, { minimumFractionDigits: 2 })} + PHP ${item.penalty.toLocaleString(undefined, { minimumFractionDigits: 2 })} penalty`
  ).join('\n');

  const message = `OFFICIAL NOTICE - OVERDUE ACCOUNT\n\nDear ${tenantName},\n\nThis is an official notice from MEEDO - Odiongan Public Market regarding your stall rental for Stall ${stallNumber}.\n\nOutstanding coverage periods:\n${periodLines}\n\nTotal amount due: PHP ${amountDue.toLocaleString(undefined, {minimumFractionDigits: 2})}\nTotal penalty (25%): PHP ${penalty.toLocaleString(undefined, {minimumFractionDigits: 2})}\nTotal amount payable: PHP ${totalDue.toLocaleString(undefined, {minimumFractionDigits: 2})}\nDays overdue: ${daysOverdue} days\n\nPlease settle your account immediately at the market office to avoid further penalties or legal action.\n\nThank you for your prompt attention to this matter.\n\n- MEEDO Management`;

  const handleCopy = async () => {
    setCopyError('');
    try {
      await navigator.clipboard.writeText(message);
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch (error) {
      console.error('Unable to copy the notice message:', error);
      setCopyError('Could not copy the notice. Check browser clipboard permissions, then use Copy Notice to Paste.');
    }
  };

  if (isLoading) {
    return (
      <div style={{ 
        display: 'flex', 
        flexDirection: 'column', 
        alignItems: 'center', 
        justifyContent: 'center', 
        minHeight: '100vh', 
        width: '100%',
        background: '#f8fafc' 
      }}>
        <div style={{ 
          width: '48px', 
          height: '48px', 
          border: '4px solid #e2e8f0', 
          borderTop: '4px solid #3b82f6', 
          borderRadius: '50%', 
          animation: 'spin 1s linear infinite' 
        }}></div>
        <p style={{ marginTop: '20px', color: '#64748b', fontSize: '15px', fontWeight: 500, fontFamily: 'Inter, sans-serif' }}>
          Loading overdue notice...
        </p>
        <style>{`
          @keyframes spin { 
            0% { transform: rotate(0deg); } 
            100% { transform: rotate(360deg); } 
          }
        `}</style>
      </div>
    );
  }

  if (fetchError) {
    return (
      <div className="content-wrapper message-page">
        <p className="message-error" role="alert">Unable to load the overdue notice: {fetchError}</p>
        <Link to="/stall-monitoring" className="message-back">Back to stalls</Link>
      </div>
    );
  }

  return (
    <div className="content-wrapper message-page message-page-notice">
      <header className="message-page-header">
        <div className="message-page-title">
          <span className="message-page-eyebrow"><i className="fa-solid fa-triangle-exclamation"></i> Tenant communications</span>
          <h1>Overdue payment notice</h1>
          <p>Review the outstanding balance and notice before contacting the tenant.</p>
        </div>
        <Link to="/stall-monitoring" className="message-back">
          <i className="fa-solid fa-arrow-left"></i> Back to stalls
        </Link>
      </header>

      <main className="message-card">
        <section className="message-details" aria-labelledby="notice-details-title">
          <div className="message-section-heading">
            <div>
              <span className="message-section-kicker">Outstanding payment</span>
              <h2 id="notice-details-title">{tenantName}</h2>
            </div>
            <span className="message-status message-status-danger"><i className="fa-solid fa-triangle-exclamation"></i> {daysOverdue} days overdue</span>
          </div>
          <div className="message-facts">
            <div className="message-fact">
              <span>Stall</span><strong>{stallNumber || '—'}</strong>
            </div>
            <div className="message-fact">
              <span>Coverage periods</span><strong>{outstandingItems.length}</strong>
            </div>
            <div className="message-fact">
              <span>Base amount</span><strong>₱{amountDue.toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong>
            </div>
            <div className="message-fact">
              <span>Penalty</span><strong className="message-danger-text">+ ₱{penalty.toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong>
            </div>
            <div className="message-fact message-fact-amount">
              <span>Total due</span><strong>₱{totalDue.toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong>
            </div>
          </div>
          <div className="message-periods">
            <strong>Outstanding periods</strong>
            {outstandingItems.map((item, index) => (
              <div className="message-period-row" key={`${item.coveragePeriod}-${index}`}>
                <span>{item.coveragePeriod}</span>
                <span>₱{item.principal.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
                <span className="message-danger-text">+ ₱{item.penalty.toLocaleString(undefined, { minimumFractionDigits: 2 })}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="message-preview-section" aria-labelledby="notice-preview-title">
          <div className="message-section-heading">
            <div>
              <span className="message-section-kicker">Formal notice</span>
              <h2 id="notice-preview-title">Message preview</h2>
            </div>
            <span className="message-heading-icon" aria-hidden="true">
              <i className="fa-regular fa-message"></i>
            </span>
          </div>
          <div className="message-preview">{message}</div>
        </section>

        <footer className="message-actions">
          <div className="message-action-copy">
            <strong>Send through Messenger</strong>
            <span>We’ll copy this notice first. Find the tenant’s chat and paste it.</span>
          </div>
          <div className="message-action-buttons">
            <a
              className="message-button message-button-primary"
              href="https://www.messenger.com/"
              target="_blank"
              rel="noreferrer"
              aria-label="Copy notice and open Messenger"
              onClick={() => void handleCopy()}
            >
              <i className="fa-brands fa-facebook-messenger"></i> Open Messenger
            </a>
            <button className="message-button message-button-secondary" onClick={handleCopy}>
              <i className="fa-regular fa-copy"></i> Copy notice
            </button>
          </div>
        </footer>

        {copied && (
          <div className="message-feedback" role="status">
            <i className="fa-solid fa-circle-check"></i> Notice copied. Paste it into the tenant’s Messenger chat.
          </div>
        )}
        {copyError && <div className="message-error" role="alert">{copyError}</div>}
      </main>
    </div>
  );
}