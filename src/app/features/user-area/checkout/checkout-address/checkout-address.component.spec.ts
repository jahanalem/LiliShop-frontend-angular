import { beforeEach, describe, expect, it, vi } from "vitest";
import type { MockedObject } from "vitest";
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ReactiveFormsModule, FormsModule } from '@angular/forms';
import { signal } from '@angular/core';
import { form } from '@angular/forms/signals';
import { of, throwError } from 'rxjs';
import { IAddress } from 'src/app/shared/models/address';
import { AccountService } from 'src/app/core/services/account.service';
import { AddressBookService } from 'src/app/core/services/address-book.service';
import { CheckoutAddressComponent } from './checkout-address.component';
import { CheckoutService } from 'src/app/core/services/checkout.service';
import { CheckoutComponent, CheckoutData } from '../checkout.component';
import { BasketService } from 'src/app/core/services/basket.service';
import { ShopCurrencyService } from 'src/app/core/services/shop-currency.service';
import { provideRouter } from '@angular/router';
import { BrowserAnimationsModule } from '@angular/platform-browser/animations';
import { MatInputModule } from '@angular/material/input';
import { MatFormFieldModule } from '@angular/material/form-field';
import { CdkStepper } from '@angular/cdk/stepper';


describe('CheckoutAddressComponent', () => {
    let component: CheckoutAddressComponent;
    let fixture: ComponentFixture<CheckoutAddressComponent>;
    let mockAccountService: MockedObject<AccountService>;

    beforeEach(async () => {
        mockAccountService = {
            updateAddress: vi.fn().mockName("AccountService.updateAddress")
        } as unknown as MockedObject<AccountService>;

        await TestBed.configureTestingModule({
            imports: [
                BrowserAnimationsModule,
                FormsModule,
                ReactiveFormsModule,
                MatInputModule,
                MatFormFieldModule,
                CheckoutAddressComponent
            ],
            providers: [
                provideRouter([]),
                { provide: AccountService, useValue: mockAccountService },
                // Template uses cdkStepperNext/Previous, which inject CdkStepper from DI.
                { provide: CdkStepper, useValue: { next: vi.fn(), previous: vi.fn() } }
            ]
        }).compileComponents();
    });

    beforeEach(() => {
        fixture = TestBed.createComponent(CheckoutAddressComponent);
        component = fixture.componentInstance;

        const checkoutModel = signal<CheckoutData>({
            address: { firstName: '', lastName: '', street: '', city: '', state: '', zipCode: '', countryCode: '' },
            payment: { nameOnCard: '' },
        });
        const checkoutForm = TestBed.runInInjectionContext(() => form(checkoutModel));
        fixture.componentRef.setInput('checkoutForm', checkoutForm);
        fixture.detectChanges();
    });


    it('should create', () => {
        expect(component).toBeTruthy();
    });

    it('should save user address on success', () => {
        const testAddress: IAddress = {
            firstName: 'John',
            lastName: 'Doe',
            street: '123 Main St.',
            city: 'Anytown',
            state: 'CA',
            zipCode: '12345'
        }; // mock an IAddress object
        const component = fixture.debugElement.children[0].componentInstance as CheckoutAddressComponent;
        mockAccountService.updateAddress.mockReturnValue(of(testAddress));

        component.saveUserAddress();

        expect(mockAccountService.updateAddress).toHaveBeenCalled();
    });

    it('should show error message on updateAddress error', () => {
        const testError = { message: 'Error updating address.' };
        const component = fixture.debugElement.children[0].componentInstance as CheckoutAddressComponent;
        mockAccountService.updateAddress.mockReturnValue(throwError(() => testError));

        component.saveUserAddress();

        expect(mockAccountService.updateAddress).toHaveBeenCalled();
    });
});

describe('Checkout delivery country', () => {
    const savedAddress: IAddress = {
        firstName: 'Ada', lastName: 'Example', street: 'Main 1', city: 'Test City',
        state: 'Test State', zipCode: '01067'
    };

    async function renderAddress(address: IAddress) {
        const updateAddress = vi.fn().mockReturnValue(of(address));
        await TestBed.configureTestingModule({
            imports: [CheckoutComponent],
            providers: [
                provideRouter([]),
                { provide: AccountService, useValue: {
                    currentUser$: of({ id: 1, email: 'buyer@example.test', token: 'synthetic' }),
                    getUserAddress: () => of(address), updateAddress,
                } },
                { provide: AddressBookService, useValue: { list: () => of([]) } },
                { provide: BasketService, useValue: { basket$: of(null), basketTotal$: of(null), getCurrentBasketValue: () => null } },
                { provide: CheckoutService, useValue: { deliveryPlan: () => of({ kind: 'unavailable' }) } },
                { provide: ShopCurrencyService, useValue: { currency: signal('eur') } },
                { provide: CdkStepper, useValue: { next: vi.fn(), previous: vi.fn() } }
            ]
        }).overrideComponent(CheckoutComponent, {
            set: { template: '<app-checkout-address [checkoutForm]="checkoutForm"></app-checkout-address>' }
        }).compileComponents();

        const fixture = TestBed.createComponent(CheckoutComponent);
        fixture.detectChanges();
        const element = fixture.nativeElement as HTMLElement;
        return {
            fixture, updateAddress,
            country: element.querySelector<HTMLInputElement>('input[autocomplete="country"]')!,
            save: element.querySelector<HTMLButtonElement>('.header-container button')!,
            next: element.querySelector<HTMLButtonElement>('.action-buttons button:last-child')!
        };
    }

    it.each([undefined, null, 'AT'])('loads legacy and saved countries (%s) without guessing a destination', async countryCode => {
        const address = countryCode === undefined ? savedAddress : { ...savedAddress, countryCode };
        const { fixture, country, next } = await renderAddress(address);
        expect(country.value).toBe(countryCode ?? '');
        expect(next.disabled).toBe(false);
        expect(fixture.componentInstance.checkoutForm.address().valid()).toBe(true);
    });

    it.each([[' de ', 'DE'], ['', null]])('saves the explicit country edit "%s"', async (value, countryCode) => {
        const { fixture, country, save, updateAddress } = await renderAddress({ ...savedAddress, countryCode: 'AT' });
        country.value = value;
        country.dispatchEvent(new Event('input'));
        fixture.detectChanges();

        expect(save.disabled).toBe(false);
        save.click();
        expect(updateAddress).toHaveBeenCalledWith({ ...savedAddress, countryCode });
    });

    it('omits a saved country when only the street is edited', async () => {
        const { fixture, save, updateAddress } = await renderAddress({ ...savedAddress, countryCode: 'AT' });
        const street = fixture.componentInstance.checkoutForm.address.street();
        street.value.set('New Street 1');
        street.markAsDirty();
        fixture.detectChanges();

        save.click();
        expect(updateAddress).toHaveBeenCalledWith({ ...savedAddress, street: 'New Street 1' });
    });

    it('blocks saving and advancing with an unassigned country code', async () => {
        const { fixture, country, save, next, updateAddress } = await renderAddress(savedAddress);
        country.value = 'ZZ';
        country.dispatchEvent(new Event('input'));
        fixture.detectChanges();

        expect(save.disabled).toBe(true);
        expect(next.disabled).toBe(true);
        expect(updateAddress).not.toHaveBeenCalled();
    });
});
