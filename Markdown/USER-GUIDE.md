# eBay RMA & Warehouse System — User Guide

## The short version

Staff enter an eBay return, record the parcel when it physically reaches the warehouse, check the received items, and recommend what should happen to each one. An authorized second person approves those next steps. The system then updates stock and keeps a history of each action. Outbound customer shipments are handled in the separate **Shipping** area.

## How the app works

The app has a browser interface and a server behind it:

1. Staff use the pages in the browser: **Overview**, **Returns**, **Check in**, **Item checks**, **Next steps**, **Shipping**, **eBay accounts**, **Suppliers**, **Reports**, and **Settings**. A person only sees actions their role allows.
2. When someone saves a form, the browser sends the entered information to the app server.
3. The server checks that the person is signed in, has the right role, and has access to the relevant eBay account or warehouse work area. It also checks that the requested action is valid at the return's current step.
4. The server saves the change and its history to the database. Inventory movements are recorded with the return or shipment that caused them. Photos and shipping or return labels are stored in private file storage.

The browser is where staff enter and review work. The server is responsible for permissions, workflow rules, stock changes, and the official record. If a button is missing or a save is blocked, check the person's role, assigned account or work area, and the return's current status.

## Roles

| Role shown in the app | Main work |
| --- | --- |
| Administrator | Manage users and settings; access all work areas. |
| Manager | Oversee returns, check-ins, item checks, next steps, stock, and shipping; approve next steps. |
| eBay staff | Enter and manage returns and shipments for assigned eBay accounts. |
| Check-in staff | Record parcels, counts, condition, and serial numbers at the dock. |
| Item checker | Verify and grade received items; suggest next steps. |
| Stock manager | Manage stock and work areas; complete eligible return processing. |
| Shipping staff | Gather, pack, and dispatch outbound shipments. |
| View only | Review permitted returns, stock, activity, and reports. |

Account and work-area assignments can further limit what a person can view or change. Managers and administrators should confirm these assignments when setting up staff access.

## Process a return from intake to completion

### Return status at a glance

| Status shown | Meaning | Next work |
| --- | --- | --- |
| Draft | Return details are saved. | Review and accept the request. |
| Accepted | The request has been reviewed. | Record whether shipment is still expected or already moving. |
| Waiting for shipment | The buyer has not sent the parcel yet. | Update when the parcel is handed to the carrier. |
| On the way | The parcel is in transit. | Wait for delivery, then record delivery if known. |
| Ready to check in | Delivery is reported. The warehouse has not counted the parcel yet. | Physically check in the package. |
| Checked in | Staff saved physical item counts. Check-in may still be open for more parcels. | Finish check-in when all parcels have been counted. |
| Being checked | Check-in is closed and item checks are underway. | Complete an item check for each received product line. |
| Waiting for approval | Every received line has been checked and next steps are awaiting approval. | An authorized second person reviews the proposal. |
| Approved | Next steps have been approved. | The app records the related inventory movements. |
| In progress | Approved next steps are applied; any remaining work can be completed. | Finish the work, then close the return. |
| Complete | The return is closed. | No further return work is expected. |
| Canceled | The return was stopped. | This is a closed state. |

### 1. Enter the return

1. Open **Returns** and choose **Create a return**.
2. Select the active eBay account and enter the eBay return request number, order number, buyer's eBay name, and return reason.
3. Add each product as a separate line. Enter its item code, title or description, eBay item number, and expected quantity. Use **Add item** for a return with multiple products.
4. Add the carrier, tracking number, internal notes, priority, or return label when available. A return label is optional.
5. Save the return. The system assigns its return number and starts it in **Draft**.

The eBay return request number can only be used once for the same eBay account. If a tracking number is already attached to another return, the app asks for a manager or administrator to approve the exception and record why it is valid.

### 2. Accept the request and follow the parcel

Open the return record. In **Return progress**, use the action that matches the real-world step:

- **Accept return request** after reviewing the intake.
- **Mark waiting for shipment** when the buyer still needs to send the item.
- **Mark package in transit** when the parcel is on the way.
- **Carrier reports delivered** when tracking says it reached the facility.

Use only the actions that match what has happened. The app may let staff skip an intermediate shipping update when the return's current status allows it. A carrier delivery update only means the parcel is reported delivered; it does not mean warehouse staff have counted or checked it in.

### 3. Check the parcel in physically

1. Open **Check in** and find the return by its return number, eBay return number, or tracking number. Staff can also open **Check in package** from an eligible return record.
2. Select the actual warehouse **Work area**. Record the number of packages, package condition, and useful notes. Add photos for damage or other evidence.
3. For every product line, enter the number physically present. If the number differs from what was expected, record why. Do not change the count to match the paperwork.
4. Each new item line is set up for serial tracking. Enter one unique serial number for every unit received on that line.
5. Choose **Confirm check-in** to save the received items. They are recorded in the set-aside stock state while they wait for an item check.
6. When all parcels have been counted, choose **Finish check-in and start item check**. If expected items are still missing, enter the reason before finishing.

Finishing check-in closes physical intake for that return and sends its received items to **Item checks**. Carrier delivery alone never performs these steps.

### 4. Check each received product line

1. Open **Item checks** and select the return.
2. For each line with received quantity, confirm whether the item code, eBay item number, and serial number match the return details.
3. Record the item's condition and whether it works. Add photos and notes when they help explain a defect or decision.
4. Choose a suggested next step, then save the item check. Work through every received line.

After all received lines have a completed item check, the return moves to **Next steps**. The suggestion is a recommendation; it does not update stock by itself.

### 5. Choose and approve what happens to the items

In **Next steps**, assign every received unit to an outcome. You can split a line across outcomes, but the total cannot be more than the amount physically received.

| Choice | What it means |
| --- | --- |
| Return to stock | Make the item available in stock after grading. |
| List on eBay | Set the item aside to be listed again. |
| Send back to supplier | Record the supplier and supplier return number. |
| Repair | Record the repair job number and repairer account. |
| Dispose | Record why the item is being disposed of. A manager or administrator must approve this. |
| Set aside | Keep the item on hold and record why. |

For each selected outcome, choose the active **Work area** where those items should go. The choices come from the warehouse locations configured in the system. If the right work area is missing, ask an administrator, manager, or stock manager to add or activate it in **Settings** before submitting the next steps.

Send the choices for approval. Stock does not change while they are pending. A manager or administrator reviews them; the person who suggested them and a person who checked the items cannot approve that same return. After approval, the app records the stock movements and the return becomes **In progress**.

When all received units have an approved outcome and the work is complete, an authorized manager, administrator, or stock manager can choose **Complete return** on the return record. Missing expected units remain documented as a check-in discrepancy; completion applies to the units that were actually received.

### 6. Create an outbound customer shipment

Outbound shipping is its own workflow. It does not happen automatically when an RMA is completed.

1. Open **Shipping** and choose **New shipment**.
2. Enter the customer name and full shipping address, item code, and quantity. Add the eBay account or order number when relevant.
3. Create the shipment. The requested stock is set aside so another shipment cannot use the same units.
4. Open the shipment and gather each item, using the barcode scanner or **Gather item**. Gather all requested units before packing.
5. Record package type, package count, and weight; add a label or packing notes if needed. Confirm packing.
6. Enter the delivery company and tracking number, then mark the shipment as shipped.

The shipment record keeps its picking, packing, and dispatch history. A cancellable shipment releases eligible reserved stock; a dispatched shipment cannot be cancelled from this workflow.

## Other areas

- **Overview** summarizes work the signed-in person is allowed to see.
- **Search** finds records by identifiers such as return number, order number, item code, or tracking number.
- **eBay accounts** and **Suppliers** hold operational records used by returns, next steps, and shipments.
- **Reports** show filtered operational data and, when permitted, allow export.
- **Settings** contains the person's profile and password, scanner and display preferences, notifications, and administrator work-area configuration.

## What the app records

Each return keeps its status changes, receiving sessions, item checks, next-step proposals and approvals, and related stock movements. The activity history shows who performed actions and when. Staff should enter counts and notes at the time work happens so the record matches the warehouse floor.

## A short staff briefing

“Enter the eBay return details and product lines in **Returns**. Accept the request and keep its parcel status current. When the parcel reaches the warehouse, use **Check in** to record its condition, actual quantities, and serial numbers, then finish check-in. Use **Item checks** to verify and grade the received products. In **Next steps**, assign every received unit an outcome and send it for approval. Once a separate authorized person approves, the system updates stock; an authorized person then completes the return. Customer orders leave through the separate **Shipping** workflow.”
