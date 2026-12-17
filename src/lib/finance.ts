export interface RentalObligation {
  principal: number;
  penalty: number;
  totalDue: number;
  overdueDays: number;
}

export function calculateRentalObligation(
  amount: number,
  amountPaid: number,
  dueDate: string | Date | null,
  gracePeriodDays = 3,
  penaltyPercent = 25
): RentalObligation {
  const principal = Math.max(0, Math.round((Number(amount) - Number(amountPaid || 0)) * 100));
  if (!dueDate) {
    return { principal: principal / 100, penalty: 0, totalDue: principal / 100, overdueDays: 0 };
  }

  const due = new Date(typeof dueDate === 'string' ? `${dueDate}T00:00:00` : dueDate);
  due.setDate(due.getDate() + gracePeriodDays);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const overdueDays = Math.max(0, Math.floor((today.getTime() - due.getTime()) / 86400000));
  const penaltyCents = overdueDays > 0
    ? Math.round(principal * (Number(penaltyPercent) / 100))
    : 0;

  return {
    principal: principal / 100,
    penalty: penaltyCents / 100,
    totalDue: (principal + penaltyCents) / 100,
    overdueDays
  };
}
