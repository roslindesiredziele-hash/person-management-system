import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { AuthService } from './auth-service';

/** Adds the Bearer token to API calls and signs the user out when the server rejects it. */
export const authInterceptor: HttpInterceptorFn = (req, next) => {
    const auth = inject(AuthService);
    const router = inject(Router);

    const token = auth.token();
    const isApiCall = req.url.startsWith('api/') || req.url.startsWith('/api/');
    const request = token && isApiCall
        ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } })
        : req;

    return next(request).pipe(
        catchError((error: unknown) => {
            const isAuthCall = req.url.includes('api/auth/');
            if (error instanceof HttpErrorResponse && error.status === 401 && token && isApiCall && !isAuthCall
                && auth.token() === token)
                {
                    auth.logout();
                    void router.navigate(['/login']);
                }
            return throwError(() => error);
        })
    );
};
