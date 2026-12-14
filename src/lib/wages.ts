import { supabase } from '@/lib/supabase';
import { formatBusinessDateKey } from '@/lib/work-hours';

export const WAGE_CURRENCY = 'GBP';
const money = new Intl.NumberFormat('en-GB', { style: 'currency', currency: WAGE_CURRENCY });

export type PayType = 'daily' | 'hourly' | 'monthly';

export type WageRate = {
  id: string;
  pay_type: PayType;
  rate: number;
  overtime_rate: number | null;
  effective_from: string;
};

export type WageLine = Omit<WageRate, 'id'> & {
  month: string | null;
  working_days: number | null;
  days_present: number;
  paid_days: number;
  paid_non_working_days: number;
  regular_hours: number;
  overtime_hours: number;
  total: number;
};

export type EmployeeSalary = {
  employee_id: string;
  full_name: string;
  has_wage: boolean;
  days_present: number;
  regular_hours: number;
  overtime_hours: number;
  unrated_days: number;
  unrated_hours: number;
  total: number;
  lines: WageLine[];
};

export type SalarySummary = {
  employees: EmployeeSalary[];
  grand_total: number;
};

export function formatMoney(amount: number) {
  return money.format(amount);
}

export function formatWageRate(wage: Omit<WageRate, 'id' | 'effective_from'>) {
  const rate = formatMoney(wage.rate);
  switch (wage.pay_type) {
    case 'daily': return `${rate} per day`;
    case 'monthly': return `${rate} per month`;
    case 'hourly': return `${rate} per hour, ${formatMoney(wage.overtime_rate ?? wage.rate)} overtime per hour`;
  }
}

export function formatWageLinePeriod(line: WageLine) {
  const rateStart = formatBusinessDateKey(line.effective_from, {
    day: 'numeric', month: 'short', year: 'numeric',
  });
  return line.month
    ? `${formatBusinessDateKey(line.month, { month: 'short', year: 'numeric' })} · ${line.working_days} weekdays · rate since ${rateStart}`
    : `Rate since ${rateStart}`;
}

export function formatWageHours(regular: number, overtime: number) {
  return `${regular.toFixed(2)} regular hrs · ${overtime.toFixed(2)} overtime hrs`;
}

export function formatWageDays(line: WageLine) {
  if (line.pay_type !== 'monthly') return `${line.days_present} days present`;
  return `${line.paid_days} paid weekdays · ${line.paid_non_working_days} credited non-working days`;
}

export async function getSalarySummary(startDate: string, endDate: string): Promise<SalarySummary> {
  const { data, error } = await supabase.rpc('get_salary_summary', {
    p_start_date: startDate,
    p_end_date: endDate,
  });
  if (error || !data) throw new Error('Unable to load the salary summary. Please try again.');
  return data as SalarySummary;
}

export async function getEmployeeSalarySummary(
  employeeId: string, startDate: string, endDate: string,
): Promise<EmployeeSalary | null> {
  const { data, error } = await supabase.rpc('get_employee_salary_summary', {
    p_employee_id: employeeId,
    p_start_date: startDate,
    p_end_date: endDate,
  });
  if (error) throw new Error('Unable to load the employee’s wages. Please try again.');
  return data as EmployeeSalary | null;
}
