"use client";

import * as React from "react";
import { Input } from "@/components/ui/input";

export interface ShippingAddressFormValues {
  street1: string;
  street2: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
}

export const EMPTY_SHIPPING_ADDRESS: ShippingAddressFormValues = {
  street1: "",
  street2: "",
  city: "",
  state: "",
  postalCode: "",
  country: "",
};

/**
 * Formats non-empty address and phone fields into the API `shippingAddress` object,
 * returning `undefined` when nothing was entered so blank shipments stay clean.
 */
export function buildShippingAddressPayload(
  address: ShippingAddressFormValues,
  options?: { name?: string; phone?: string }
) {
  const street1 = address.street1.trim() || undefined;
  const street2 = address.street2.trim() || undefined;
  const city = address.city.trim() || undefined;
  const state = address.state.trim() || undefined;
  const postalCode = address.postalCode.trim() || undefined;
  const country = address.country.trim() || undefined;
  const phone = options?.phone?.trim() || undefined;

  if (!street1 && !street2 && !city && !state && !postalCode && !country && !phone) {
    return undefined;
  }

  return {
    name: options?.name?.trim() || undefined,
    street1,
    street2,
    city,
    state,
    postalCode,
    country,
    phone,
  };
}

interface ShippingAddressFieldsProps {
  idPrefix: string;
  value: ShippingAddressFormValues;
  onChange: (next: ShippingAddressFormValues) => void;
}

/** Shared optional shipping-address form fields used across shipment creation dialogs. */
export function ShippingAddressFields({
  idPrefix,
  value,
  onChange,
}: ShippingAddressFieldsProps) {
  const setField = (field: keyof ShippingAddressFormValues, nextVal: string) => {
    onChange({ ...value, [field]: nextVal });
  };

  return (
    <>
      <div>
        <label htmlFor={`${idPrefix}Street1`} className="mb-1 block text-sm font-medium">
          Street address (optional)
        </label>
        <Input
          id={`${idPrefix}Street1`}
          placeholder="House number and street name (optional)"
          value={value.street1}
          onChange={(e) => setField("street1", e.target.value)}
        />
      </div>

      <div>
        <label htmlFor={`${idPrefix}Street2`} className="mb-1 block text-sm font-medium">
          Apt, suite, unit (optional)
        </label>
        <Input
          id={`${idPrefix}Street2`}
          placeholder="Apartment, suite, unit, building, floor"
          value={value.street2}
          onChange={(e) => setField("street2", e.target.value)}
        />
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${idPrefix}City`} className="mb-1 block text-sm font-medium">
            City (optional)
          </label>
          <Input
            id={`${idPrefix}City`}
            placeholder="City"
            value={value.city}
            onChange={(e) => setField("city", e.target.value)}
          />
        </div>
        <div>
          <label htmlFor={`${idPrefix}State`} className="mb-1 block text-sm font-medium">
            State / Province (optional)
          </label>
          <Input
            id={`${idPrefix}State`}
            placeholder="State"
            value={value.state}
            onChange={(e) => setField("state", e.target.value)}
          />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3">
        <div>
          <label htmlFor={`${idPrefix}PostalCode`} className="mb-1 block text-sm font-medium">
            Postal / ZIP code (optional)
          </label>
          <Input
            id={`${idPrefix}PostalCode`}
            placeholder="ZIP or postal code"
            value={value.postalCode}
            onChange={(e) => setField("postalCode", e.target.value)}
          />
        </div>
        <div>
          <label htmlFor={`${idPrefix}Country`} className="mb-1 block text-sm font-medium">
            Country (optional)
          </label>
          <Input
            id={`${idPrefix}Country`}
            placeholder="Country"
            value={value.country}
            onChange={(e) => setField("country", e.target.value)}
          />
        </div>
      </div>
    </>
  );
}
