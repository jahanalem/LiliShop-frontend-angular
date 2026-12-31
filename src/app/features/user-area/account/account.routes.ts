import { Routes } from '@angular/router';
import { authGuard } from 'src/app/core/guards/auth.guard';
import { LoginComponent } from './login/login.component';
import { RegisterComponent } from './register/register.component';
import { ForgotPasswordComponent } from './forgot-password/forgot-password.component';
import { ResetPasswordComponent } from './reset-password/reset-password.component';

export const ACCOUNT_ROUTES: Routes = [
  { path: 'addresses', canMatch: [authGuard], loadComponent: () => import('./address-book/address-book.component').then(m => m.AddressBookComponent),
    data: { breadcrumb: 'AddressBook.Title' } },
  { path: 'login', component: LoginComponent },
  { path: 'register', component: RegisterComponent },
  { path: 'forgot-password', component: ForgotPasswordComponent },
  { path: 'reset-password', component: ResetPasswordComponent },
];
