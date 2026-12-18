export interface RentalObligation {
  principal: number;
  penalty: number;
  totalDue: number;
  overdueDays: number;
}

export function getRentalCoverageEndDate(
  billingStartDate: string | Date | null
): Date | null {
  if (!billingStartDate) return null;

  const start = typeof billingStartDate === 'string'
    ? new Date(`${billingStartDate.split('T')[0]}T00:00:00`)
    : new Date(billingStartDate);
  if (Number.isNaN(start.getTime())) return null;

  const coverageEnd = new Date(start.getFullYear(), start.getMonth() + 1, 1);
  const lastDayOfEndMonth = new Date(
    coverageEnd.getFullYear(),
    coverageEnd.getMonth() + 1,
    0
  ).getDate();
  coverageEnd.setDate(Math.min(start.getDate(), lastDayOfEndMonth));
  return coverageEnd;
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
