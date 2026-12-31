export interface Person {
    name: string;
    surname: string;
    age: number;
    pet?: string | null;
    contactRole: "owner" | "vet" | "sitter" | "emergency";
    phone: string | null;
    email: string | null;
}

export interface PersonDb extends Person {
    id: number;
}
