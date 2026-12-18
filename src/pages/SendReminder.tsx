import { useEffect, useState } from 'react';
import { Link, useSearchParams, useNavigate } from 'react-router-dom';
import { supabase } from '../supabase/lib/supabase';
import { recordAuditLog } from '../supabase/lib/audit';
import '../css/reminder.css';

export default function SendReminder() {
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const stallId = searchParams.get('stall');

  const [stall, setStall] = useState<any>(null);
  const [tenant, setTenant] = useState<any>(null);
  const [payment, setPayment] = useState<any>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState('');

  useEffect(() => {
    if (!stallId) {
      navigate('/stall-monitoring');
      return;
    }
    fetchData();
  }, [stallId, navigate]);

  async function fetchData() {
    try {
      // 1. Fetch Stall
      const { data: stallData } = await supabase
        .from('stalls')
        .select('*')
        .eq('id', stallId)
        .single();
      setStall(stallData);

      // 2. Fetch Active Tenant
      const { data: tenantData } = await supabase
        .from('tenants')
        .select('*')
        .eq('stall_id', stallId)
        .eq('status', 'active')
        .maybeSingle();
      setTenant(tenantData);

      // 3. Fetch Oldest Unpaid Payment
      const { data: paymentData } = await supabase
        .from('payments')
        .select('*')
        .eq('stall_id', stallId)
        .neq('status', 'Paid')
        .order('due_date', { ascending: true })
        .limit(1)
        .maybeSingle();
      
      if (paymentData) setPayment(paymentData);

      // 4. Audit Log
      await recordAuditLog('Prepare Reminder', `Prepared a payment reminder for stall '${stallData?.stall_number}'.`, 'Stall', Number(stallId));
    } catch (err) {
      console.error(err);
    } finally {
      setIsLoading(false);
    }
  }

  const tenantName = tenant?.full_name || stall?.tenant_name || 'Valued Tenant';
  const stallNumber = stall?.stall_number || '';
  const monthlyRent = payment?.amount || stall?.monthly_rent || 0;
  const contactNumber = tenant?.contact_number || '';
  
  // Calculate Coverage Period dynamically based on the specific bill's due date
  let coveragePeriod = 'N/A';
  
  if (payment?.due_date) {
    const startObj = new Date(payment.due_date);
    const endObj = new Date(startObj);
    endObj.setMonth(endObj.getMonth() + 1);
    
    // Handle months with fewer days (e.g., Jan 31 -> Feb 28)
    if (endObj.getDate() !== startObj.getDate()) {
      endObj.setDate(0);
    }

    coveragePeriod = `${startObj.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })} to ${endObj.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`;
  }

  // Added the coverage period to the message
  const message = `Dear ${tenantName},\n\nThis is a friendly reminder from MEEDO - Odiongan Public Market that your monthly stall rental for Stall ${stallNumber} is due.\n\nCoverage Period: ${coveragePeriod}\nAmount Due: PHP ${Number(monthlyRent).toLocaleString(undefined, {minimumFractionDigits: 2})}\n\nPlease settle your payment at the market office before the due date to avoid penalties.\n\nThank you for your continued support!\n\n- MEEDO Management`;

  const handleCopy = async () => {
    setCopyError('');
    try {
      await navigator.clipboard.writeText(message);
      if (payment?.id) {
        void supabase.from('payment_reminders')
          .update({
            recipient: contactNumber || tenantName,
            channel: 'Manual',
            delivery_status: 'Prepared',
            delivery_result: 'Reminder copied to clipboard for manual delivery.'
          })
          .eq('payment_id', payment.id)
          .then(() => undefined);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 3000);
    } catch (error) {
      console.error('Unable to copy the reminder message:', error);
      setCopyError('Could not copy the message. Check browser clipboard permissions, then use Copy Message to Paste.');
    }
  };

  // ==========================================
  // BEAUTIFUL CENTERED LOADING SCREEN
  // ==========================================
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
          Loading reminder data...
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
    <div className="content-wrapper message-page">
      <header className="message-page-header">
        <div className="message-page-title">
          <span className="message-page-eyebrow"><i className="fa-solid fa-bell"></i> Tenant communications</span>
          <h1>Payment reminder</h1>
          <p>Review the payment details and prepare a friendly reminder for the tenant.</p>
        </div>
        <Link to="/stall-monitoring" className="message-back">
          <i className="fa-solid fa-arrow-left"></i> Back to stalls
        </Link>
      </header>

      <main className="message-card">
        <section className="message-details" aria-labelledby="reminder-details-title">
          <div className="message-section-heading">
            <div>
              <span className="message-section-kicker">Payment details</span>
              <h2 id="reminder-details-title">Reminder for {tenantName}</h2>
            </div>
            <span className="message-status"><i className="fa-solid fa-circle-info"></i> Due soon</span>
          </div>
          <div className="message-facts">
            <div className="message-fact">
              <span>Stall</span><strong>{stallNumber || '—'}</strong>
            </div>
            <div className="message-fact">
              <span>Coverage period</span><strong>{coveragePeriod}</strong>
            </div>
            <div className="message-fact message-fact-amount">
              <span>Amount due</span><strong>₱{Number(monthlyRent).toLocaleString(undefined, { minimumFractionDigits: 2 })}</strong>
            </div>
            <div className="message-fact">
              <span>Contact number</span><strong>{contactNumber || 'Not provided'}</strong>
            </div>
          </div>
        </section>

        <section className="message-preview-section" aria-labelledby="reminder-preview-title">
          <div className="message-section-heading">
            <div>
              <span className="message-section-kicker">Ready to send</span>
              <h2 id="reminder-preview-title">Message preview</h2>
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
            <span>We’ll copy this message first. Find the tenant’s chat and paste it.</span>
          </div>
          <div className="message-action-buttons">
            <a
              className="message-button message-button-primary"
              href="https://www.messenger.com/"
              target="_blank"
              rel="noreferrer"
              aria-label="Copy reminder and open Messenger"
              onClick={() => void handleCopy()}
            >
              <i className="fa-brands fa-facebook-messenger"></i> Open Messenger
            </a>
            <button className="message-button message-button-secondary" onClick={handleCopy}>
              <i className="fa-regular fa-copy"></i> Copy message
            </button>
          </div>
        </footer>

        {copied && (
          <div className="message-feedback" role="status">
            <i className="fa-solid fa-circle-check"></i> Reminder copied. Paste it into the tenant’s Messenger chat.
          </div>
        )}
        {copyError && <div className="message-error" role="alert">{copyError}</div>}
      </main>
    </div>
  );
}