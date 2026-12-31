export interface Person {
    id?: number;
    name: string;
    surname: string;
    age: number;
    pet?: string | null;
    petCount?: number;
    contactRole?: 'owner' | 'vet' | 'sitter' | 'emergency';
    phone?: string | null;
    email?: string | null;
}
