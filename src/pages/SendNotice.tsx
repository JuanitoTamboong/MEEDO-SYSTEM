import { useEffect, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { supabase } from '../supabase/lib/supabase';
import { recordAuditLog } from '../supabase/lib/audit';
import { calculateRentalObligation } from '../lib/finance';
import '../css/reminder.css';

export default function SendNotice() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const paymentId = searchParams.get('payment');

  const [payment, setPayment] = useState<any>(null);
  const [stall, setStall] = useState<any>(null);
  const [tenant, setTenant] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');

  useEffect(() => {
    if (!paymentId) {
      navigate('/stall-monitoring');
      return;
    }
    fetchData();
  }, [paymentId, navigate]);

  async function fetchData() {
    try {
      // 1. Fetch Payment
      const { data: paymentData } = await supabase
        .from('payments')
        .select('*')
        .eq('id', paymentId)
        .single();
      setPayment(paymentData);

      if (paymentData) {
        // 2. Fetch Stall
        const { data: stallData } = await supabase
          .from('stalls')
          .select('*')
          .eq('id', paymentData.stall_id)
          .single();
        setStall(stallData);

        // 3. Fetch Active Tenant
        const { data: tenantData } = await supabase
          .from('tenants')
          .select('*')
          .eq('stall_id', paymentData.stall_id)
          .eq('status', 'active')
          .maybeSingle();
        setTenant(tenantData);

        // 4. Audit Log
        await recordAuditLog('Prepare Overdue Notice', `Prepared an overdue notice for stall '${stallData?.stall_number}'.`, 'Payment', Number(paymentId));
      }
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  }

  const tenantName = tenant?.full_name || 'Valued Tenant';
  const stallNumber = stall?.stall_number || '';
  const amountDue = Number(payment?.amount || 0);
  
  // Calculate Penalty and Total Due
  const penalty = Number(payment?.penalty) || calculateRentalObligation(
   amountDue,
   Number(payment?.amount_paid || 0),
   payment?.due_date || null,
   Number(payment?.grace_period_days || 3)
  ).penalty;
  const totalDue = amountDue + penalty;
  
  const dueDate = payment?.due_date || new Date().toISOString().split('T')[0];
  const graceDays = payment?.grace_period_days || 3;

  // 🛑 Calculate Coverage Period
  let coveragePeriod = 'N/A';
  if (payment?.due_date) {
    const startObj = new Date(payment.due_date);
    const endObj = new Date(startObj);
    endObj.setMonth(endObj.getMonth() + 1);
    
    if (endObj.getDate() !== startObj.getDate()) {
      endObj.setDate(0);
    }

    coveragePeriod = `${startObj.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })} to ${endObj.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`;
  }

  // 🛑 Calculate Days Overdue ACCURATELY
  const dueDateObj = new Date(dueDate);
  const penaltyStartDate = new Date(dueDateObj);
  penaltyStartDate.setDate(penaltyStartDate.getDate() + graceDays);
  penaltyStartDate.setHours(0, 0, 0, 0); 

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const diffTime = today.getTime() - penaltyStartDate.getTime();
  const daysOverdue = diffTime > 0 ? Math.floor(diffTime / (1000 * 60 * 60 * 24)) : 0;

  // 🛑 Updated Message to use Coverage Period
  const message = `OFFICIAL NOTICE - OVERDUE ACCOUNT\n\nDear ${tenantName},\n\nThis is an official notice from MEEDO - Odiongan Public Market regarding your stall rental for Stall ${stallNumber}.\n\nCoverage Period: ${coveragePeriod}\nAmount Due: PHP ${amountDue.toLocaleString(undefined, {minimumFractionDigits: 2})}\nPenalty (25%): PHP ${penalty.toLocaleString(undefined, {minimumFractionDigits: 2})}\nTotal Amount Due: PHP ${totalDue.toLocaleString(undefined, {minimumFractionDigits: 2})}\nDays Overdue: ${daysOverdue} days\n\nPlease settle your account immediately at the market office to avoid further penalties or legal action.\n\nThank you for your prompt attention to this matter.\n\n- MEEDO Management`;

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
              <span>Coverage period</span><strong>{coveragePeriod}</strong>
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