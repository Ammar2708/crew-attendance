import type { jsPDF } from 'jspdf';
import type { Styles } from 'jspdf-autotable';
import { Platform } from 'react-native';

import { groupCompletedTasksByDate } from '@/lib/completed-task-dates';
import { formatPhotoAddress, formatPhotoCaptureTime } from '@/lib/task-photos';
import {
  formatMoney, formatWageDays, formatWageHours, formatWageLinePeriod, formatWageRate, getEmployeeSalarySummary,
  type EmployeeSalary, type SalarySummary,
} from '@/lib/wages';
import { BUSINESS_TIMEZONE, LATE_GRACE_MINUTES, WORK_START_HOUR } from '@/lib/work-hours';
import type { AttendanceReport } from '@/types/reports';

const ink: [number, number, number] = [26, 43, 62];
const tableHeader: Partial<Styles> = { fillColor: [235, 240, 245], textColor: ink, fontStyle: 'bold' };
const margin = { top: 20, left: 16, right: 16, bottom: 22 };

export async function createReportDocument(title: string, documentTitle = title) {
  const [{ jsPDF }, { autoTable }] = await Promise.all([
    // Use the portable build so Metro never selects jsPDF's Node-only entry.
    import('jspdf/dist/jspdf.es.min.js'), import('jspdf-autotable'),
  ]);
  const pdf = new jsPDF({ format: 'a4', unit: 'mm', compress: true });
  pdf.setProperties({ title: documentTitle, author: 'Prime Build Work Limited' });
  pdf.setFillColor(...ink);
  pdf.rect(0, 0, 210, 32, 'F');
  pdf.setTextColor(255, 255, 255);
  pdf.setFontSize(10);
  pdf.text('PRIME BUILD WORK LIMITED', 16, 12);
  pdf.setFontSize(22);
  pdf.text(title, 16, 24);
  return { pdf, autoTable };
}

/** Searchable A4 PDF with repeated table headings and numbered pages. */
export async function attendanceReportPdf(report: AttendanceReport, wages?: EmployeeSalary | null) {
  const { pdf, autoTable } = await createReportDocument('Attendance report', `Attendance report - ${report.employee.full_name}`);
  const time = (value: string | null) => value
    ? new Date(value).toLocaleTimeString('en-GB', {
      timeZone: BUSINESS_TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }) : '—';
  autoTable(pdf, {
    startY: 39, margin: { left: 16, right: 16 }, theme: 'plain',
    styles: { fontSize: 11, textColor: ink, cellPadding: 2, overflow: 'linebreak' },
    body: [[report.employee.full_name], [report.periodLabel]],
    didParseCell: (data) => {
      if (data.row.index === 0) data.cell.styles.fontStyle = 'bold';
    },
  });
  const tableEnd = () => (pdf as typeof pdf & { lastAutoTable: { finalY: number } }).lastAutoTable.finalY;
  autoTable(pdf, {
    startY: tableEnd() + 5, margin, theme: 'grid',
    head: [['Attendance summary', 'Value', 'Task summary', 'Value']],
    body: [
      ['Days present', String(report.daysPresent), 'Tasks assigned', String(report.totalAssigned)],
      ['Total hours', report.totalHours.toFixed(2), 'Tasks completed', String(report.totalCompleted)],
      ['Regular hours', report.regularHours.toFixed(2), 'Completion rate', `${Math.round(report.completionRate)}%`],
      ['Overtime hours', report.overtimeHours.toFixed(2), '', ''],
      ...(report.unpaidLunchHours > 0 ? [['Unpaid lunch hours', report.unpaidLunchHours.toFixed(2), '', '']] : []),
      ['Late arrivals', String(report.lateArrivalCount), '', ''],
      ['Absences', String(report.absenceCount), '', ''],
    ],
    styles: { fontSize: 9, cellPadding: 3, textColor: ink, lineColor: [221, 227, 233] },
    headStyles: tableHeader,
  });
  autoTable(pdf, {
    startY: tableEnd() + 8, margin,
    head: [['Date', 'Clock in', 'Clock out', 'Total hrs', 'Regular', 'Overtime', 'Unpaid lunch', 'Status']],
    body: report.days.length ? report.days.map(day => [
      day.date, time(day.clockInTime), time(day.clockOutTime),
      day.totalHours.toFixed(2), day.regularHours.toFixed(2), day.overtimeHours.toFixed(2),
      day.unpaidLunchHours.toFixed(2),
      day.isPresent ? (day.isLate ? 'Late' : 'On time')
        : day.isWeekday ? 'Absent' : 'Weekend',
    ]) : [['No attendance records in this period.', '', '', '', '', '', '', '']],
    theme: 'striped', styles: { fontSize: 8, cellPadding: 2.5, textColor: ink },
    headStyles: tableHeader, alternateRowStyles: { fillColor: [243, 246, 249] }, rowPageBreak: 'avoid',
  });
  if (wages === null) {
    autoTable(pdf, {
      startY: tableEnd() + 8, margin, theme: 'plain',
      body: [['Wages unavailable for this employee and period.']],
      styles: { fontSize: 9, textColor: ink },
    });
  } else if (wages?.employee_id === report.employee.id) {
    const totals = [
      ['Days present', String(wages.days_present)],
      ['Regular hours', wages.regular_hours.toFixed(2)],
      ['Overtime hours', wages.overtime_hours.toFixed(2)],
      ['Employee total', wages.has_wage ? formatMoney(wages.total) : 'Wage not set'],
    ];
    if (wages.unrated_days > 0 || wages.unrated_hours > 0) {
      totals.push(['Work without a rate', `${wages.unrated_days} days present, ${wages.unrated_hours.toFixed(2)} hrs`]);
    }
    autoTable(pdf, {
      startY: tableEnd() + 8, margin, theme: 'grid',
      head: [['Wages', `${report.startDate} to ${report.endDate}`]],
      body: totals,
      styles: { fontSize: 9, cellPadding: 3, textColor: ink },
      headStyles: tableHeader,
    });
    if (wages.lines.length) {
      autoTable(pdf, {
        startY: tableEnd() + 2, margin, theme: 'striped',
        head: [['Rate period', 'Days / hours worked', 'Rate', 'Pay']],
        body: wages.lines.map((line) => [
          formatWageLinePeriod(line),
          `${formatWageDays(line)}\n${formatWageHours(line.regular_hours, line.overtime_hours)}`,
          formatWageRate(line),
          formatMoney(line.total),
        ]),
        styles: { fontSize: 9, cellPadding: 3, textColor: ink, overflow: 'linebreak' },
        headStyles: tableHeader, rowPageBreak: 'avoid',
      });
    }
  }

  const groups = groupCompletedTasksByDate(report.completedTasks, BUSINESS_TIMEZONE);
  autoTable(pdf, {
    startY: tableEnd() + 8, margin, theme: 'plain', head: [['Completed tasks']],
    body: groups.length ? [] : [['No tasks were completed in this period.']],
    headStyles: tableHeader, styles: { fontSize: 10, textColor: ink },
  });

  for (const group of groups) {
    for (const task of group.tasks) {
      autoTable(pdf, {
        startY: tableEnd() + 4, margin, theme: 'grid',
        head: [[task.title, group.date === 'unknown' ? 'Completion date unavailable' : group.date]],
        body: [[task.siteAddress, task.photos.length ? `${task.photos.length} completion attachment(s)` : 'No attachments']],
        styles: { fontSize: 9, cellPadding: 3, textColor: ink }, headStyles: tableHeader,
        rowPageBreak: 'avoid',
      });
      for (const [index, photo] of task.photos.entries()) {
        let image: { bytes: Uint8Array; width: number; height: number } | undefined;
        if (photo.kind === 'photo' && photo.url) {
          try {
            const response = await fetch(photo.url);
            if (!response.ok) throw new Error(`Photo download returned HTTP ${response.status}.`);
            const bytes = new Uint8Array(await response.arrayBuffer());
            const properties = pdf.getImageProperties(bytes);
            const scale = Math.min(84 / properties.width, 58 / properties.height);
            image = { bytes, width: properties.width * scale, height: properties.height * scale };
          } catch (error) {
            console.warn('Unable to prepare an attendance report photo.', photo.id, error);
          }
        } else if (photo.kind === 'photo') {
          console.warn('No signed URL is available for an attendance report photo.', photo.id);
        }
        const lines = [`${task.title} · ${photo.kind === 'video' ? 'Video' : 'Photo'} ${index + 1}`];
        if (photo.kind === 'video') lines.push('Play video in Task Details');
        else if (!image) lines.push('Photo unavailable');
        if (photo.audit) {
          lines.push(formatPhotoCaptureTime(photo.audit), formatPhotoAddress(photo.audit));
          if (photo.audit.latitude !== null && photo.audit.longitude !== null) {
            lines.push(`${photo.audit.latitude.toFixed(6)}, ${photo.audit.longitude.toFixed(6)}`);
          }
        }
        autoTable(pdf, {
          startY: tableEnd(), margin, theme: 'grid', body: [[lines.join('\n')]],
          styles: {
            fontSize: 9, cellPadding: { top: image ? image.height + 5 : 3, bottom: 3, left: 3, right: 3 },
            textColor: ink, overflow: 'linebreak',
          },
          rowPageBreak: 'avoid',
          didDrawCell: ({ cell }) => {
            if (!image) return;
            try {
              pdf.addImage(image.bytes, '', cell.x + 3, cell.y + 3, image.width, image.height, photo.id, 'FAST');
            } catch (error) {
              console.warn('Unable to embed an attendance report photo.', photo.id, error);
              pdf.text('Photo unavailable', cell.x + 3, cell.y + 8);
            }
          },
        });
      }
    }
  }
  return finishReport(pdf, 'ATTENDANCE REPORT',
    `Times: ${BUSINESS_TIMEZONE}. Late after ${WORK_START_HOUR}:00 + ${LATE_GRACE_MINUTES} min. Hours shown to 2 decimals.`);
}

export async function payrollSummaryPdf(summary: SalarySummary, startDate: string, endDate: string) {
  const { pdf, autoTable } = await createReportDocument('All-employee wages report');
  pdf.setTextColor(...ink);
  pdf.setFontSize(11);
  pdf.text(`${startDate} to ${endDate}`, margin.left, 43);
  autoTable(pdf, {
    startY: 49, margin, theme: 'grid', rowPageBreak: 'avoid', showFoot: 'lastPage',
    head: [['Employee', 'Days present', 'Regular hrs', 'Overtime hrs', 'Rates used', 'Employee total']],
    body: summary.employees.length ? summary.employees.map((employee) => [
      employee.full_name, String(employee.days_present), employee.regular_hours.toFixed(2),
      employee.overtime_hours.toFixed(2),
      employee.lines.map((line) => `${formatWageRate(line)} (${formatWageLinePeriod(line)})`).join('\n'),
      employee.has_wage ? formatMoney(employee.total) : 'Wage not set',
    ]) : [[{ content: 'No active employees.', colSpan: 6 }]],
    foot: [[{ content: 'Grand total for all employees', colSpan: 5 }, formatMoney(summary.grand_total)]],
    styles: { fontSize: 9, cellPadding: 3, textColor: ink, overflow: 'linebreak' },
    headStyles: tableHeader, footStyles: tableHeader,
  });
  return finishReport(pdf, 'ALL-EMPLOYEE WAGES REPORT');
}

export function finishReport(pdf: jsPDF, title: string, note?: string) {
  const generated = new Date().toLocaleString('en-GB', { timeZone: BUSINESS_TIMEZONE });
  const pages = pdf.getNumberOfPages();
  for (let page = 1; page <= pages; page++) {
    pdf.setPage(page);
    pdf.setFontSize(8);
    pdf.setTextColor(93, 109, 126);
    if (page > 1) pdf.text(`PRIME BUILD WORK LIMITED  /  ${title}`, 16, 12);
    pdf.setDrawColor(221, 227, 233);
    pdf.line(16, 277, 194, 277);
    pdf.setFontSize(7);
    if (note) pdf.text(note, 16, 282);
    pdf.text(`Generated ${generated} (${BUSINESS_TIMEZONE})`, 16, 287);
    pdf.text(`Page ${page} of ${pages}`, 194, 287, { align: 'right' });
  }
  const data = pdf.output('arraybuffer');
  if (!data?.byteLength) throw new Error('PDF generation returned an empty document.');
  return data;
}

export async function downloadAttendanceReport(report: AttendanceReport, isOwner: boolean) {
  const wages = isOwner
    ? await getEmployeeSalarySummary(report.employee.id, report.startDate, report.endDate).catch((error: unknown) => {
        console.error('Unable to load wages for the attendance report PDF.', error);
        return null;
      })
    : undefined;
  const data = await attendanceReportPdf(report, wages);
  const filename = `attendance-${report.employee.id}-${report.days[0]?.date ?? 'report'}-${report.days.at(-1)?.date ?? 'summary'}.pdf`;
  await downloadPdf(data, filename);
}

export async function downloadPayrollSummary(summary: SalarySummary, startDate: string, endDate: string) {
  const data = await payrollSummaryPdf(summary, startDate, endDate);
  await downloadPdf(data, `all-employee-wages-${startDate}-${endDate}.pdf`);
}

export async function downloadPdf(data: ArrayBuffer, filename: string, dialogTitle = 'Save attendance report') {
  if (Platform.OS === 'web') {
    const url = URL.createObjectURL(new Blob([data], { type: 'application/pdf' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    return;
  }
  const { File, Paths } = await import('expo-file-system');
  const Sharing = await import('expo-sharing');
  if (!await Sharing.isAvailableAsync()) throw new Error('File sharing is unavailable on this device.');
  const file = new File(Paths.cache, filename);
  file.write(new Uint8Array(data));
  await Sharing.shareAsync(file.uri, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf', dialogTitle });
}
