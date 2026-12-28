# eBay RMA & Warehouse System — User Guide

## The short version

Staff enter an eBay return, record the parcel when it physically reaches the warehouse, and check the received items. eBay staff make the final processing decision. The system updates stock and completes the return when every received item has an outcome. Outbound customer shipments are handled in the separate **Shipping** area.

## How the app works

The app has a browser interface and a server behind it:

1. Staff use the pages in the browser: **Overview**, **Returns**, **Receive & check**, **Processing**, **Shipping**, **eBay accounts**, **Suppliers**, **Reports**, and **Settings**. A person only sees actions their permissions allow.
2. When someone saves a form, the browser sends the entered information to the app server.
3. The server checks that the person is signed in, has the required permission, and has access to the relevant eBay account or warehouse work area. It also checks that the requested action is valid at the return's current step.
4. The server saves the change and its history to the database. Inventory movements are recorded with the return or shipment that caused them. Photos and shipping or return labels are stored in private file storage.

The browser is where staff enter and review work. The server is responsible for permissions, workflow rules, stock changes, and the official record. If a button is missing or a save is blocked, check the person's role, assigned account or work area, and the return's current status.

## Roles

| Role shown in the app | Main work |
| --- | --- |
| Admin | Full access, including user, permission, and setting management. |
| Manager | Oversee daily operations, inventory, staff workflows, approvals, and reports. |
| Warehouse Staff | Check in and inspect items, then pick, pack, and ship. Stock information is viewable; stock management can be granted separately. |
| eBay Staff | Manage returns and make final processing decisions for assigned accounts. |
| View Only | Review permitted information without changing records. |

Each user can also have specific permissions allowed or blocked on top of their role. Account and work-area assignments further limit what a person can view or change. Admins should confirm these settings when setting up staff access.

## Process a return from intake to completion

### Return status at a glance

| Status shown | Meaning | Next work |
| --- | --- | --- |
| Draft | An older return saved before returns started as accepted. | Cancel it if it should not proceed. |
| Accepted | The return is active. | Carrier tracking moves it to check-in. |
| Waiting for shipment | The buyer has not sent the parcel yet. | Update when the parcel is handed to the carrier. |
| On the way | The parcel is in transit. | Wait for delivery, then record delivery if known. |
| Ready to check in | Delivery is reported. The warehouse has not counted the parcel yet. | Physically check in the package. |
| Checked in | Staff saved physical item counts. Check-in may still be open for more parcels. | Finish check-in when all parcels have been counted. |
| Being checked | An older return is in a separate item-check step. | Finish the item check so the return reaches review. |
| Decision needed | Check-in and any required item checks are complete. | eBay staff records a final outcome for every received item. |
| Decision approved | A legacy decision was approved. | The app records the related inventory movements. |
| Processing | A legacy or partial decision has been applied. | Finish any remaining item decisions. |
| Completed | The final decision and inventory movements are recorded. | No further return work is expected. |
| Canceled | The return was stopped. | This is a closed state. |

### 1. Enter the return

1. Open **Returns** and choose **Create a return**.
2. Select the active eBay account and enter the eBay return request number, order number, buyer's eBay name, and return reason.
3. Add each product as a separate line. Enter its item ID, title or description, eBay item number, and expected quantity. Use **Add item** for a return with multiple products.
4. Add the carrier, tracking number, internal notes, priority, or return label when available. A return label is optional.
5. Save the return. The system assigns its return number and starts it in **Accepted**.

The eBay return request number can only be used once for the same eBay account. If a tracking number is already attached to another return, the app asks for a manager or administrator to approve the exception and record why it is valid.

### Find a return from its label

On **Returns**, select **Upload label** and choose or drop a PDF, JPG, PNG, or WebP file. PDFs can contain up to three pages and files can be up to 12 MB. The app reads the label and shows matching returns, including archived returns within your access scope.

Use **Edit** beside the label search to correct the extracted identifiers. If the label cannot be read, enter a tracking or order number in the dialog. Select the clear button to return to the usual list. Uploaded search files are processed temporarily and are not attached to a return.

### 2. Follow the parcel

Open the return record. Configure 17TRACK in **Settings → App status** to refresh carrier scans and advance warehouse deliveries automatically.


Use only the actions that match what has happened. The app may let staff skip an intermediate shipping update when the return's current status allows it. A carrier delivery update only means the parcel is reported delivered; it does not mean warehouse staff have counted or checked it in.

### 3. Check the parcel in physically

1. Open **Receive & check** and find the return by its return number, eBay return number, or tracking number. Staff can also open **Check in package** from an eligible return record.
2. Choose the package condition, then add item photos and notes about the items when they help explain a defect.
3. For every product line, enter the number physically present. Do not change the count to match the paperwork; if fewer units arrived than expected, enter the reason before confirming.
4. Each new item line is set up for serial tracking. Enter one unique serial number for every unit received on that line.
5. Choose **Confirm check-in**. The received items are recorded and the return becomes available for an eBay processing decision. If expected items are missing, enter the reason before confirming.

Carrier delivery alone never performs these steps.

### 4. Choose final outcomes for the items

In **Processing**, assign every received unit to an outcome. You can split a line across outcomes, but the total cannot be more than the amount physically received.

| Choice | What it means |
| --- | --- |
| Return to stock | Make the item available in stock after grading. |
| List on eBay | Set the item aside to be listed again. |
| Repair | Record the repair job number and repairer account. |
| Dispose | Record why the item is being disposed of. eBay staff need scrap authorization. |
| Set aside | Keep the item on hold and record why. |

The app places those items in the standard area for each outcome.

Approve the decision. The app records the stock movements immediately and completes the return when all physically received items have an outcome. A person who checked the items cannot finalize that return.

Missing expected units remain documented as a check-in discrepancy; completion applies to the units that were actually received.

### 5. Create an outbound customer shipment

Outbound shipping is its own workflow. It does not happen automatically when an RMA is completed.

1. Open **Shipping** and choose **New shipment**.
2. Enter the customer name or eBay order number, then select the inventory items and quantities to send. Use **Add item** to include more products.
3. Create the shipment. The requested stock is set aside so another shipment cannot use the same units.
4. Open the shipment and gather each item with **Gather item**. Gather all requested units before packing.
5. Record the package count, add a label if needed, and confirm packing.
6. To print in bulk, open **Shipping**, choose your filters, and select **Print packing documents**. The PDF includes parcel slips and available carrier labels across all pages. Choose **All** to include both open and packed shipments. Check the missing label list, then choose **Print all**.
7. Enter the delivery company and tracking number, then mark the shipment as shipped.

The shipment record keeps its picking, packing, and dispatch history. A cancellable shipment releases eligible reserved stock; a dispatched shipment cannot be cancelled from this workflow.

## Other areas

- **Inventory**: Creating an item starts with one unit of stock. Change the initial quantity before saving when needed. When a return decision creates a new eBay item ID, inventory staff with access to that work area get a notification. The ID is marked in red until they confirm it has been written on the physical item.
- **Overview** summarizes work the signed-in person is allowed to see.
- **Search** finds records by identifiers such as return number, order number, item ID, or tracking number.
- **eBay accounts** holds seller accounts used by returns, listings, and shipments.
- **Reports** show filtered operational data and, when permitted, allow export.
- **Settings** contains the person's profile and password, display preferences, notifications, and administrator work-area configuration.

## What the app records

Each return keeps its status changes, receiving sessions, item checks, final decisions, and related stock movements. Activity logs record page opens, shipment picking and packing, inventory changes, item decisions, stock movements, actors, and status changes. Staff should enter counts and notes at the time work happens so the record matches the warehouse floor.

## A short staff briefing

“Enter the eBay return details and product lines in **Returns**. Accept the request and keep its parcel status current. When the parcel reaches the warehouse, use **Receive & check** to record its condition, actual quantities, and serial numbers, finish check-in, and verify and grade the received products. In **Processing**, eBay staff assign every received unit an outcome and approve the final decision. The system updates stock and completes the return automatically. Customer orders leave through the separate **Shipping** workflow.”
