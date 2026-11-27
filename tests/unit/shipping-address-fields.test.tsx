// @vitest-environment jsdom
import * as React from "react";
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import {
  buildShippingAddressPayload,
  EMPTY_SHIPPING_ADDRESS,
  ShippingAddressFields,
} from "@/components/shipping/ShippingAddressFields";

describe("ShippingAddressFields", () => {
  it("omits shippingAddress payload when all address and phone fields are blank", () => {
    expect(buildShippingAddressPayload(EMPTY_SHIPPING_ADDRESS, { name: "Frank Yount", phone: "   " })).toBeUndefined();
  });

  it("trims populated fields into a shippingAddress payload", () => {
    expect(
      buildShippingAddressPayload(
        {
          street1: " 123 Main St ",
          street2: "",
          city: " Austin ",
          state: " TX ",
          postalCode: " 78701 ",
          country: " US ",
        },
        { name: " Frank Yount ", phone: " 555-0100 " }
      )
    ).toEqual({
      name: "Frank Yount",
      street1: "123 Main St",
      street2: undefined,
      city: "Austin",
      state: "TX",
      postalCode: "78701",
      country: "US",
      phone: "555-0100",
    });
  });

  it("renders all address inputs and updates fields via onChange", () => {
    const onChange = vi.fn();
    render(
      <ShippingAddressFields
        idPrefix="regular"
        value={EMPTY_SHIPPING_ADDRESS}
        onChange={onChange}
      />
    );

    fireEvent.change(screen.getByLabelText("Street address (optional)"), {
      target: { value: "500 Congress Ave" },
    });
    expect(onChange).toHaveBeenCalledWith({
      ...EMPTY_SHIPPING_ADDRESS,
      street1: "500 Congress Ave",
    });

    expect(screen.getByLabelText("Apt, suite, unit (optional)")).toBeTruthy();
    expect(screen.getByLabelText("City (optional)")).toBeTruthy();
    expect(screen.getByLabelText("State / Province (optional)")).toBeTruthy();
    expect(screen.getByLabelText("Postal / ZIP code (optional)")).toBeTruthy();
    expect(screen.getByLabelText("Country (optional)")).toBeTruthy();
  });
});
