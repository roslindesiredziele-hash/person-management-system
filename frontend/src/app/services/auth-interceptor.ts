import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { AuthService } from './auth-service';

function readCsrfCookie(): string | null {
    const entry = document.cookie.split(';').map((part) => part.trim())
        .find((part) => part.startsWith('pms_csrf='));
    if (!entry) return null;
    try {
        return decodeURIComponent(entry.slice('pms_csrf='.length));
    } catch {
        return null;
    }
}

export const authInterceptor: HttpInterceptorFn = (req, next) => {
    const auth = inject(AuthService);
    const router = inject(Router);
    const isApiCall = req.url.startsWith('api/') || req.url.startsWith('/api/');
    const isSafeMethod = ['GET', 'HEAD', 'OPTIONS'].includes(req.method.toUpperCase());

    let request = isApiCall ? req.clone({ withCredentials: true }) : req;
    if (isApiCall && !isSafeMethod) {
        const csrf = readCsrfCookie();
        if (csrf) request = request.clone({ setHeaders: { 'X-CSRF-Token': csrf } });
    }

    return next(request).pipe(
        catchError((error: unknown) => {
            const isAuthCall = req.url.includes('api/auth/');
            if (error instanceof HttpErrorResponse && error.status === 401 && auth.isLoggedIn() && isApiCall && !isAuthCall) {
                auth.clearLocalSession();
                void router.navigate(['/login']);
            }
            return throwError(() => error);
        })
    );
};
