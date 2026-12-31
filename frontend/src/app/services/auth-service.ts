import { HttpClient } from '@angular/common/http';
import { Injectable, computed, inject, signal } from '@angular/core';
import { Observable, catchError, map, of, tap } from 'rxjs';

export interface AuthUser {
    id: number;
    username: string;
    role: 'user' | 'admin';
    mfaEnabled?: boolean;
}

export interface AuthResponse {
    user?: AuthUser;
    mfaRequired?: boolean;
    challengeId?: string;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
    private readonly http = inject(HttpClient);
    private readonly _user = signal<AuthUser | null>(null);

    constructor() {
        // Remove tokens left behind by the earlier localStorage-based release.
        try {
            localStorage.removeItem('pms.token');
            localStorage.removeItem('pms.user');
        } catch {
            // Storage may be unavailable; the current session remains cookie-only.
        }
    }

    readonly user = this._user.asReadonly();
    readonly username = computed(() => this._user()?.username ?? null);
    readonly isLoggedIn = computed(() => this._user() !== null);

    restoreSession(): Observable<void> {
        return this.http.get<AuthUser>('api/auth/me', { withCredentials: true }).pipe(
            tap((user) => this._user.set(user)),
            map(() => undefined),
            catchError(() => {
                this._user.set(null);
                return of(undefined);
            })
        );
    }

    login(username: string, password: string): Observable<AuthResponse> {
        return this.http.post<AuthResponse>('api/auth/login', { username, password }, { withCredentials: true }).pipe(
            tap((response) => { if (response.user) this._user.set(response.user); })
        );
    }

    setupMfa(): Observable<{ secret: string; otpauthUrl: string }> {
        return this.http.post<{ secret: string; otpauthUrl: string }>('api/auth/mfa/setup', {}, { withCredentials: true });
    }

    enableMfa(code: string): Observable<{ recoveryCodes: string[] }> {
        return this.http.post<{ recoveryCodes: string[] }>('api/auth/mfa/enable', { code }, { withCredentials: true }).pipe(
            tap(() => this._user.set(null))
        );
    }

    disableMfa(code: string): Observable<void> {
        return this.http.post<void>('api/auth/mfa/disable', { code }, { withCredentials: true }).pipe(
            tap(() => this._user.set(null))
        );
    }

    verifyMfa(challengeId: string, code: string): Observable<AuthResponse> {
        return this.http.post<AuthResponse>('api/auth/mfa/verify', { challengeId, code }, { withCredentials: true }).pipe(
            tap((response) => { if (response.user) this._user.set(response.user); })
        );
    }

    register(username: string, password: string): Observable<AuthResponse> {
        return this.http.post<AuthResponse>('api/auth/register', { username, password }, { withCredentials: true }).pipe(
            tap((response) => { if (response.user) this._user.set(response.user); })
        );
    }

    logout(): void {
        this.http.post<void>('api/auth/logout', {}, { withCredentials: true }).pipe(
            tap(() => this._user.set(null)),
            // If the server cannot confirm revocation, keep the UI session state.
            // Clearing only client state would leave the HttpOnly cookie valid.
            catchError(() => of(undefined))
        ).subscribe();
    }

    clearLocalSession(): void {
        this._user.set(null);
    }
}
