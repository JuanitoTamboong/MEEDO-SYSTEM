interface StallPaymentStatusRecord {
  status: string;
  due_date: string | null;
  month_covered: string | null;
  grace_period_days: number | null;
}

interface ActiveTenantBillingInfo {
  registration_date: string | null;
}

export function getStallPaymentStatus(
  stallStatus: string,
  activeTenant: ActiveTenantBillingInfo | null | undefined,
  payments: readonly StallPaymentStatusRecord[],
  today = new Date()
) {
  if (stallStatus !== 'Occupied' || !activeTenant) return 'Available';

  const unpaidPayments = payments.filter(payment => payment.status !== 'Paid');
  const currentDueBill = unpaidPayments.find(payment => {
    const dueDate = new Date(payment.due_date || '');
    dueDate.setHours(0, 0, 0, 0);
    return dueDate <= today;
  });
  const nextBill = unpaidPayments.find(payment => {
    const dueDate = new Date(payment.due_date || '');
    dueDate.setHours(0, 0, 0, 0);
    return dueDate > today;
  });
  const activeBill = currentDueBill || nextBill;

  if (!activeBill) return 'Paid';

  const fixedDay = activeTenant.registration_date
    ? new Date(activeTenant.registration_date).getDate()
    : 5;
  const startDate = new Date(activeBill.month_covered || '');
  startDate.setDate(fixedDay);
  const penaltyStartDate = new Date(startDate);
  penaltyStartDate.setMonth(penaltyStartDate.getMonth() + 1);
  penaltyStartDate.setDate(penaltyStartDate.getDate() + (activeBill.grace_period_days || 3));
  penaltyStartDate.setHours(0, 0, 0, 0);

  return today > penaltyStartDate ? 'Overdue' : 'Pending';
}
