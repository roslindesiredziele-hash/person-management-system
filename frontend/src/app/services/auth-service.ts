import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, tap } from 'rxjs';

export interface AuthResponse {
    token: string;
    user: { id: number; username: string };
}

const TOKEN_KEY = 'pms.token';
const USER_KEY = 'pms.user';

function readStorage(key: string): string | null {
    try {
        return localStorage.getItem(key);
    } catch {
        return null;
    }
}

function writeStorage(key: string, value: string | null): void {
    try {
        if (value === null) {
            localStorage.removeItem(key);
        } else {
            localStorage.setItem(key, value);
        }
    } catch {
        // Storage can be unavailable (private mode); the session then lasts until the page closes.
    }
}

@Injectable({ providedIn: 'root' })
export class AuthService {
    private readonly http = inject(HttpClient);

    private readonly _token = signal<string | null>(readStorage(TOKEN_KEY));
    private readonly _username = signal<string | null>(readStorage(USER_KEY));

    readonly token = this._token.asReadonly();
    readonly username = this._username.asReadonly();
    readonly isLoggedIn = computed(() => this._token() !== null);

    login(username: string, password: string): Observable<AuthResponse> {
        return this.http.post<AuthResponse>('api/auth/login', { username, password }).pipe(
            tap((response) => this.startSession(response))
        );
    }

    register(username: string, password: string): Observable<AuthResponse> {
        return this.http.post<AuthResponse>('api/auth/register', { username, password }).pipe(
            tap((response) => this.startSession(response))
        );
    }

    logout(): void {
        this._token.set(null);
        this._username.set(null);
        writeStorage(TOKEN_KEY, null);
        writeStorage(USER_KEY, null);
    }

    private startSession(response: AuthResponse): void {
        this._token.set(response.token);
        this._username.set(response.user.username);
        writeStorage(TOKEN_KEY, response.token);
        writeStorage(USER_KEY, response.user.username);
    }
}
