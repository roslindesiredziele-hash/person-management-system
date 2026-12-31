export interface DashboardItem {
    id: number;
    petId: number;
    petName: string;
    species: string;
    kind: string;
    title: string;
    performedOn: string;
    dueOn: string;
    repeatEveryDays: number | null;
}

export interface CareDashboard {
    asOf: string;
    days: number;
    throughDate: string;
    overdue: DashboardItem[];
    dueSoon: DashboardItem[];
    counts: { overdue: number; dueSoon: number };
}

export interface CompletionResult {
    completed: true;
    alreadyCompleted: boolean;
    recordId: number;
    nextRecordId: number | null;
}
