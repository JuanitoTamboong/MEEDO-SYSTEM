import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { supabase } from '../supabase/lib/supabase';
import { recordAuditLog } from '../supabase/lib/audit';
import '../css/register-tenants.css';

interface AvailableStall {
  id: number;
  stall_number: string;
  section_id: number;
  section_name?: string;
  icon_class?: string;
  monthly_rent: number;
}

interface RegistrationResult {
  tenant_id: number;
  stall_number: string;
  reactivated: boolean;
  current_month_already_paid: boolean;
  existing_receipt_number: string | null;
  pending_months: number;
}

function dateKey(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function toDisplayDate(isoDate: string): string {
  if (!isoDate) return '';
  const parts = isoDate.split('-');
  if (parts.length === 3) return `${parts[1]}/${parts[2]}/${parts[0]}`;
  return isoDate;
}

function toIsoDate(displayDate: string): string {
  const parts = displayDate.split('/');
  if (parts.length === 3) return `${parts[2]}-${parts[0]}-${parts[1]}`;
  return displayDate;
}

export default function RegisterTenant() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const reactivationTenantId = searchParams.get('reactivate');
  const requestedStallId = searchParams.get('stall');

  const [totalTenants, setTotalTenants] = useState(0);
  const [newThisMonth, setNewThisMonth] = useState(0);
  const [availableStalls, setAvailableStalls] = useState<AvailableStall[]>([]);
  const [paidReceiptsByMonth, setPaidReceiptsByMonth] = useState<Record<string, string | null>>({});

  const [formData, setFormData] = useState({
    full_name: '',
    date_of_birth: '',
    contact_number: '',
    street: '',
    barangay: '',
    city: '',
    stall_id: requestedStallId || '',
    business_name: '',
    registration_date: dateKey(new Date())
  });

  const [regDateDisplay, setRegDateDisplay] = useState(toDisplayDate(dateKey(new Date())));
  const [orNumber, setOrNumber] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');

  const fetchData = useCallback(async (tenantIdToLoad = reactivationTenantId) => {
    try {
      const { count: tenantsCount } = await supabase
        .from('tenants')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'active');
      setTotalTenants(tenantsCount || 0);

      const startOfMonth = new Date();
      startOfMonth.setDate(1);
      startOfMonth.setHours(0, 0, 0, 0);

      const { count: newCount } = await supabase
        .from('tenants')
        .select('*', { count: 'exact', head: true })
        .eq('status', 'active')
        .gte('created_at', startOfMonth.toISOString());
      setNewThisMonth(newCount || 0);

      const { data: stallsData } = await supabase
        .from('stalls')
        .select(`
          id,
          stall_number,
          section_id,
          monthly_rent,
          sections (
            section_name,
            icon_class
          )
        `)
        .eq('status', 'Vacant')
        .order('stall_number', { ascending: true });

      if (stallsData) {
        const formattedStalls = stallsData.map((s: any) => ({
          id: s.id,
          stall_number: s.stall_number,
          section_id: s.section_id,
          monthly_rent: s.monthly_rent,
          section_name: s.sections?.section_name || 'Unassigned',
          icon_class: s.sections?.icon_class || 'fa-store'
        }));
        setAvailableStalls(formattedStalls);
      }

      if (tenantIdToLoad) {
        const { data: tenantData, error: tenantError } = await supabase
          .from('tenants')
          .select('*')
          .eq('id', tenantIdToLoad)
          .eq('status', 'inactive')
          .maybeSingle();
        if (tenantError) throw tenantError;
        if (!tenantData) throw new Error('This tenant is no longer inactive. Refresh the tenant directory and try again.');

        const { data: paidPayments, error: paidPaymentsError } = await supabase
          .from('payments')
          .select('month_covered, receipt_number, payment_transactions!fk_payments_transaction(receipt_number)')
          .eq('tenant_id', tenantData.id)
          .eq('status', 'Paid')
          .order('month_covered', { ascending: false });
        if (paidPaymentsError) throw paidPaymentsError;

        const paidReceiptMap: Record<string, string | null> = {};
        (paidPayments || []).forEach(payment => {
          if (payment.month_covered) {
            paidReceiptMap[payment.month_covered.slice(0, 7)] = payment.receipt_number
              || payment.payment_transactions?.[0]?.receipt_number
              || null;
          }
        });
        setPaidReceiptsByMonth(paidReceiptMap);

        const { data: previousContracts, error: contractError } = await supabase
          .from('contracts')
          .select('stall_id')
          .eq('tenant_id', tenantData.id)
          .order('updated_at', { ascending: false })
          .limit(1);
        if (contractError) throw contractError;

        const previousStallId = tenantData.stall_id ?? previousContracts?.[0]?.stall_id ?? null;
        const previousStallIsAvailable = previousStallId !== null
          && (stallsData || []).some(stall => stall.id === previousStallId);
        const requestedStallNumber = requestedStallId ? Number(requestedStallId) : null;
        const requestedStallIsAvailable = requestedStallNumber !== null
          && (stallsData || []).some(stall => stall.id === requestedStallNumber);
        const stallIdToSelect = previousStallIsAvailable
          ? String(previousStallId)
          : requestedStallIsAvailable
            ? String(requestedStallNumber)
            : '';

        const registrationDate = dateKey(new Date());
        setOrNumber(paidReceiptMap[registrationDate.slice(0, 7)] || '');
        setFormData({
          full_name: tenantData.full_name || '',
          date_of_birth: tenantData.date_of_birth || '',
          contact_number: tenantData.contact_number || '',
          street: tenantData.street || '',
          barangay: tenantData.barangay || '',
          city: tenantData.city || '',
          stall_id: stallIdToSelect,
          business_name: tenantData.business_name || '',
          registration_date: registrationDate
        });
        setRegDateDisplay(toDisplayDate(registrationDate));
      } else {
        setPaidReceiptsByMonth({});
      }
    } catch (err: any) {
      setErrorMsg(err.message);
    } finally {
      setIsLoading(false);
    }
  }, [reactivationTenantId, requestedStallId]);

  useEffect(() => {
    void Promise.resolve().then(() => fetchData());
  }, [fetchData]);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    setFormData({ ...formData, [e.target.name]: e.target.value });
  };

  const handleRegDateChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    let value = e.target.value.replace(/\D/g, ''); 
    if (value.length > 8) value = value.slice(0, 8); 

    let formatted = '';
    if (value.length > 0) formatted += value.slice(0, 2);
    if (value.length > 2) formatted += '/' + value.slice(2, 4);
    if (value.length > 4) formatted += '/' + value.slice(4, 8);

    setRegDateDisplay(formatted);
    const isoDate = toIsoDate(formatted);
    setFormData({ ...formData, registration_date: isoDate });
    if (reactivationTenantId) {
      setOrNumber(formatted.length === 10 ? paidReceiptsByMonth[isoDate.slice(0, 7)] || '' : '');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setIsSubmitting(true);
    setErrorMsg('');
    setSuccessMsg('');

    const trimmedOr = orNumber.trim();
    if (trimmedOr && !/^\d{3,12}$/.test(trimmedOr)) {
      setErrorMsg('Receipt number must contain 3 to 12 digits.');
      setIsSubmitting(false);
      return;
    }

    if (!formData.full_name || !formData.contact_number || !formData.stall_id || !formData.business_name) {
      setErrorMsg('Please fill in all required fields.');
      setIsSubmitting(false);
      return;
    }

    if (!formData.registration_date || regDateDisplay.length !== 10) {
      setErrorMsg('Please enter a valid Registration Date in MM/DD/YYYY format.');
      setIsSubmitting(false);
      return;
    }

    const regDateOnly = new Date(formData.registration_date + 'T00:00:00');
    
    if (isNaN(regDateOnly.getTime())) {
      setErrorMsg('Invalid date. Please use MM/DD/YYYY or use the calendar icon.');
      setIsSubmitting(false);
      return;
    }

    const todayOnly = new Date();
    todayOnly.setHours(0, 0, 0, 0);
    if (regDateOnly > todayOnly) {
      setErrorMsg('Registration date cannot be in the future.');
      setIsSubmitting(false);
      return;
    }

    try {
      const selectedStall = availableStalls.find(s => s.id === Number(formData.stall_id));
      if (!selectedStall) throw new Error('Selected stall is no longer available.');

      if (!reactivationTenantId) {
        const { data: inactiveTenants, error: inactiveTenantError } = await supabase
          .from('tenants')
          .select('id, full_name, contact_number')
          .eq('status', 'inactive')
          .eq('contact_number', formData.contact_number.trim());
        if (inactiveTenantError) throw inactiveTenantError;

        const matchingInactiveTenants = (inactiveTenants || []).filter(
          tenant => tenant.full_name.trim().toLowerCase() === formData.full_name.trim().toLowerCase()
        );
        if (matchingInactiveTenants.length > 1) {
          throw new Error('More than one inactive tenant matches these details. Please resolve the duplicate records in Tenant Directory.');
        }
        if (matchingInactiveTenants.length === 1) {
          navigate(
            `/tenants?tenant=inactive&search=${encodeURIComponent(formData.full_name.trim())}&action=reactivate&stall=${selectedStall.id}`
          );
          return;
        }
      }

      const { data: registrationData, error: registrationError } = await supabase.rpc('register_tenant_with_initial_rent', {
        p_full_name: formData.full_name.trim(),
        p_date_of_birth: formData.date_of_birth || null,
        p_contact_number: formData.contact_number.trim(),
        p_street: formData.street.trim() || null,
        p_barangay: formData.barangay.trim() || null,
        p_city: formData.city.trim() || null,
        p_stall_id: selectedStall.id,
        p_business_name: formData.business_name.trim(),
        p_registration_date: formData.registration_date,
        p_existing_tenant_id: reactivationTenantId ? Number(reactivationTenantId) : null,
        p_receipt_number: hasPaidRegistrationMonth ? null : (trimmedOr || null)
      });
      if (registrationError) throw registrationError;
      if (!registrationData || typeof registrationData !== 'object') {
        throw new Error('Registration completed without a confirmation response. Refresh the tenant list before trying again.');
      }
      const registration = registrationData as RegistrationResult;

      await recordAuditLog(
        'Register Tenant',
        `${registration.reactivated ? 'Reactivated' : 'Registered'} tenant '${formData.full_name}' to stall '${registration.stall_number}' ` +
        `(reg. date ${formData.registration_date}; ${registration.pending_months} pending month(s) back-billed).`,
        'Tenant',
        registration.tenant_id
      );

      setSuccessMsg(
        `Tenant ${formData.full_name} ${registration.reactivated ? 'reactivated' : 'registered'} successfully!` +
        (registration.current_month_already_paid
          ? ` The registration month was already paid, so no extra charge was made.${registration.existing_receipt_number ? ` Existing OR #${registration.existing_receipt_number} was kept.` : ''} Any OR entered was not used.`
          : ` The registration-month rent was recorded using OR #${trimmedOr}.`) +
        (registration.pending_months > 0
          ? ` ${registration.pending_months} additional unpaid month(s) have been automatically billed.`
          : '')
      );
      if (reactivationTenantId) {
        navigate('/register-tenant', { replace: true });
      }

      setFormData({
        full_name: '',
        date_of_birth: '',
        contact_number: '',
        street: '',
        barangay: '',
        city: '',
        stall_id: '',
        business_name: '',
        registration_date: dateKey(new Date())
      });
      setRegDateDisplay(toDisplayDate(dateKey(new Date())));
      setOrNumber('');

      if (!reactivationTenantId) {
        void fetchData(null);
      }

    } catch (error: any) {
      setErrorMsg(error.message || 'An error occurred while registering the tenant.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const registrationMonthKey = formData.registration_date.slice(0, 7);
  const hasPaidRegistrationMonth = Boolean(reactivationTenantId)
    && Object.prototype.hasOwnProperty.call(paidReceiptsByMonth, registrationMonthKey);
  const selectedStallDetails = availableStalls.find(s => s.id === Number(formData.stall_id));

  if (isLoading) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', minHeight: '80vh', width: '100%' }}>
        <div style={{ width: '48px', height: '48px', border: '4px solid #e2e8f0', borderTop: '4px solid #3b82f6', borderRadius: '50%', animation: 'spin 1s linear infinite' }}></div>
        <p style={{ marginTop: '20px', color: '#64748b', fontSize: '15px', fontWeight: 500 }}>Loading form data...</p>
        <style>{`@keyframes spin { 0% { transform: rotate(0deg); } 100% { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  return (
    <div className="content-wrapper">
      <div className="page-header">
        <div>
          <h1>{reactivationTenantId ? 'Reactivate Tenant' : 'Register Tenant'}</h1>
          <p>{reactivationTenantId ? 'Review the tenant details, choose a vacant stall, and complete the reactivation.' : 'Add a new business to the market and assign a stall.'}</p>
        </div>
        <div className="header-actions">
          <Link to="/dashboard" className="btn-secondary">
            <i className="fa-solid fa-arrow-left"></i> Back
          </Link>
        </div>
      </div>

      <div className="metric-row">
        <div className="metric-box">
          <div className="metric-icon blue"><i className="fa-solid fa-users"></i></div>
          <div className="metric-data">
            <div className="metric-label">Total Tenants</div>
            <div className="metric-value">{totalTenants}</div>
          </div>
        </div>
        <div className="metric-box">
          <div className="metric-icon green"><i className="fa-solid fa-user-plus"></i></div>
          <div className="metric-data">
            <div className="metric-label">New This Month</div>
            <div className="metric-value">{newThisMonth}</div>
          </div>
        </div>
        <div className="metric-box">
          <div className="metric-icon orange"><i className="fa-solid fa-store"></i></div>
          <div className="metric-data">
            <div className="metric-label">Available Stalls</div>
            <div className="metric-value">{availableStalls.length}</div>
          </div>
        </div>
      </div>

      <div className="form-container">
        <div className="form-header-bar">
          <div className="form-header-title">
            <i className="fa-solid fa-file-invoice"></i> {reactivationTenantId ? 'Tenant Reactivation Form' : 'Tenant Registration Form'}
          </div>
          <div className="form-header-help">
            All fields marked with <span style={{ color: '#dc2626' }}>*</span> are required.
          </div>
        </div>

        <div className="form-body">
          <form onSubmit={handleSubmit}>
            <div className="form-section">
              <div className="section-header">
                <div className="section-icon"><i className="fa-solid fa-user"></i></div>
                <h3>Personal Information</h3>
              </div>
              <div className="form-grid grid-3">
                <div className="input-group">
                  <label>Full Name <span className="required">*</span></label>
                  <input type="text" name="full_name" value={formData.full_name} onChange={handleChange} placeholder="Full Name" required />
                </div>
                <div className="input-group">
                  <label>Date of Birth</label>
                  <input type="date" name="date_of_birth" value={formData.date_of_birth} onChange={handleChange} />
                </div>
                <div className="input-group">
                  <label>Contact Number <span className="required">*</span></label>
                  <input type="text" name="contact_number" value={formData.contact_number} onChange={handleChange} placeholder="Contact Number" required />
                </div>
              </div>
            </div>

            <div className="form-section">
              <div className="section-header">
                <div className="section-icon"><i className="fa-solid fa-location-dot"></i></div>
                <h3>Current Address</h3>
              </div>
              <div className="form-grid grid-2">
                <div className="input-group">
                  <label>Street / Purok</label>
                  <input type="text" name="street" value={formData.street} onChange={handleChange} placeholder="Street" />
                </div>
                <div className="input-group">
                  <label>Barangay</label>
                  <input type="text" name="barangay" value={formData.barangay} onChange={handleChange} placeholder="Barangay" />
                </div>
                <div className="input-group">
                  <label>City / Municipality</label>
                  <input type="text" name="city" value={formData.city} onChange={handleChange} placeholder="City" />
                </div>
              </div>
            </div>

            <div className="form-section">
              <div className="section-header">
                <div className="section-icon"><i className="fa-solid fa-store"></i></div>
                <h3>Business & Payment Assignment</h3>
              </div>
              <div className="form-grid grid-2">
                <div className="input-group">
                  <label>Stall Assignment <span className="required">*</span></label>
                  <select name="stall_id" value={formData.stall_id} onChange={handleChange} required>
                    <option value="">Select an available stall...</option>
                    {availableStalls.map(stall => (
                      <option key={stall.id} value={stall.id}>
                        [{stall.section_name}] {stall.stall_number} — ₱{stall.monthly_rent.toLocaleString(undefined, { minimumFractionDigits: 2 })}/month
                      </option>
                    ))}
                  </select>

                  {selectedStallDetails && (
                    <div style={{ marginTop: '8px', padding: '8px 12px', background: '#eaf1ec', borderRadius: '6px', fontSize: '13px', color: '#217346', display: 'flex', alignItems: 'center', gap: '8px', border: '1px solid #d5dfd8' }}>
                      <i className={`fa-solid ${selectedStallDetails.icon_class}`}></i>
                      <span>Section: <strong>{selectedStallDetails.section_name}</strong></span>
                    </div>
                  )}
                </div>

                <div className="input-group">
                  <label>Business Name <span className="required">*</span></label>
                  <input type="text" name="business_name" value={formData.business_name} onChange={handleChange} placeholder="Business Name" required />
                </div>

                <div className="input-group">
                  <label>Registration Date <span className="required">*</span></label>
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <input
                      type="text"
                      name="registration_date"
                      value={regDateDisplay}
                      onChange={handleRegDateChange}
                      placeholder="MM/DD/YYYY"
                      maxLength={10}
                      required
                      style={{ width: '100%', paddingRight: '40px' }}
                    />
                    
                    <i
                      className="fa-regular fa-calendar"
                      style={{
                        position: 'absolute',
                        right: '14px',
                        color: '#64748b',
                        cursor: 'pointer',
                        fontSize: '16px'
                      }}
                      onClick={() => {
                        const hiddenInput = document.getElementById('hidden-date-picker') as HTMLInputElement;
                        if (hiddenInput) {
                          if (hiddenInput.showPicker) hiddenInput.showPicker();
                          else hiddenInput.click();
                        }
                      }}
                      title="Open Calendar"
                    ></i>

                    <input
                      id="hidden-date-picker"
                      type="date"
                      value={formData.registration_date}
                      onChange={(e) => {
                        setFormData({ ...formData, registration_date: e.target.value });
                        setRegDateDisplay(toDisplayDate(e.target.value));
                        if (reactivationTenantId) {
                          setOrNumber(paidReceiptsByMonth[e.target.value.slice(0, 7)] || '');
                        }
                      }}
                      max={dateKey(new Date())}
                      style={{
                        position: 'absolute',
                        opacity: 0,
                        width: 0,
                        height: 0,
                        border: 'none',
                        padding: 0,
                        pointerEvents: 'none'
                      }}
                      tabIndex={-1}
                    />
                  </div>
                </div>

                <div className="input-group">
                  <label>Official Receipt No.</label>
                  {hasPaidRegistrationMonth && (
                    <small style={{ color: '#217346', marginTop: '-5px' }}>
                      This month is already paid. The existing OR will be kept and no new charge will be made.
                    </small>
                  )}
                  <input
                    type="text"
                    value={orNumber}
                    onChange={(e) => setOrNumber(e.target.value)}
                    placeholder={hasPaidRegistrationMonth ? 'Already paid' : 'Required unless this month is already paid'}
                    autoComplete="off"
                    maxLength={12}
                    readOnly={hasPaidRegistrationMonth}
                  />
                </div>
              </div>
            </div>

            <div className="form-actions">
              <button type="button" className="btn-outline" onClick={() => {
                setFormData({
                  full_name: '', date_of_birth: '', contact_number: '',
                  street: '', barangay: '', city: '', stall_id: '',
                  business_name: '', registration_date: dateKey(new Date())
                });
                setRegDateDisplay(toDisplayDate(dateKey(new Date())));
                setOrNumber('');
              }}>
                Clear Form
              </button>
              <button type="submit" className="btn-primary" disabled={isSubmitting}>
                <i className="fa-solid fa-plus"></i> {isSubmitting ? 'Saving...' : reactivationTenantId ? 'Reactivate Tenant' : 'Register Tenant'}
              </button>
            </div>
          </form>
        </div>
      </div>

      {successMsg && (
        <div className="modal-backdrop active">
          <div className="modal-box" style={{ textAlign: 'center' }}>
            <div className="modal-icon success-icon" style={{ background: '#ecfdf5', color: '#059669', margin: '0 auto 16px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <i className="fa-solid fa-check" style={{ fontSize: '24px' }}></i>
            </div>
            <h3 style={{ fontSize: '20px' }}>Success!</h3>
            <p style={{ fontSize: '15px', marginTop: '8px' }}>{successMsg}</p>
            <div className="modal-actions" style={{ marginTop: '24px' }}>
              <button className="btn-primary" onClick={() => setSuccessMsg('')} style={{ width: '100%', justifyContent: 'center' }}>
                Register Another Tenant
              </button>
            </div>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="modal-backdrop active">
          <div className="modal-box" style={{ textAlign: 'center' }}>
            <div className="modal-icon danger-icon" style={{ margin: '0 auto 16px', borderRadius: '50%' }}>
              <i className="fa-solid fa-triangle-exclamation" style={{ fontSize: '24px' }}></i>
            </div>
            <h3 style={{ fontSize: '20px' }}>Registration Failed</h3>
            <p style={{ fontSize: '15px', marginTop: '8px' }}>{errorMsg}</p>
            <div className="modal-actions" style={{ marginTop: '24px' }}>
              <button className="btn-outline" onClick={() => setErrorMsg('')} style={{ width: '100%', justifyContent: 'center' }}>
                Try Again
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}