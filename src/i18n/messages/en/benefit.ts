import type { Message } from '../../format.ts';

/**
 * Benefit Mode (docs/ROADMAP_BENEFIT_MODE.md): every price is a minimum
 * donation the supporter may raise. Import-free, like the storefront
 * catalog, because the purchase controls fall back to it.
 */
export const benefit = {
  // Product page — the one amount field (R2, R3)
  'benefit.product.minimum': 'Minimum donation: {price}',
  'benefit.product.amountLabel': 'Your donation',
  'benefit.product.amountHelp': 'Any amount from {price}.',
  'benefit.product.encourage': 'Your donation keeps this project free and open to everyone. If you can, consider giving a little more!',
  'benefit.product.addToCart': 'Add to cart',
  'benefit.product.buyNow': 'Donate now',

  // Cart
  'benefit.llms.minimum': 'from {price} (minimum donation; any higher amount is welcome)',

  'benefit.cart.contribution': 'Donation',
  'benefit.cart.each': '{price} each',
  'benefit.cart.change': 'Change',
  'benefit.cart.total': 'Total donation',
  // A free donation added in the cart: the shop's single-unit donation (Gratitude)
  'benefit.cart.free.name': 'Freewill donation',
  'benefit.cart.free.question': 'Would you like to add a freewill donation?',
  'benefit.cart.free.hint': 'Any amount from {price}, on the same receipt. Donations like yours keep this project free and open to everyone.',
  'benefit.cart.free.skip': 'No, thanks',
  'benefit.cart.perks.invite': 'Would you like to add a donation with a perk too?',
  'benefit.cart.perks.link': 'See the donations with a perk',
  'benefit.cart.free.add': 'Add and continue',
  // Open campaign (R13): the cart offers a level in place of the freewill donation.
  'benefit.cart.campaign.missing': 'With {amount} more you join the campaign at the “{level}” level.',
  'benefit.cart.campaign.start': 'With {amount} you join the campaign at the “{level}” level.',
  'benefit.cart.campaign.reached': 'Your freewill donation is worth the campaign level “{level}”.',
  'benefit.cart.campaign.excess': 'With this donation you reach the campaign level “{level}”.',
  'benefit.cart.campaign.swap': 'Switch to “{level}”: {total}',
  'benefit.cart.campaign.take': 'Add “{level}”: {total}',
  'benefit.cart.campaign.swapNote': 'The level takes the place of the freewill donation.',
  'benefit.cart.campaign.has': 'You chose the campaign level “{level}”.',
  'benefit.cart.campaign.more': 'Want to do more? With {price} more you become “{level}”.',
  'benefit.cart.campaign.moreTop': 'Want to do more? You can raise the amount.',
  'benefit.cart.campaign.question': 'How much would you like to give?',
  'benefit.cart.campaign.hint': 'Type the amount or use the slider',
  'benefit.cart.campaign.from': 'from {price}',
  'benefit.cart.campaign.change': 'Change to “{level}”: {total}',

  // Donor details, collected before payment for the receipt (R14)
  'benefit.donor.heading': 'Your details for the receipt',
  'benefit.donor.intro': 'We issue a donation receipt in your name. These details are used for the receipt and kept by us.',
  'benefit.donor.privacy': 'How we handle them',
  'benefit.donor.company': 'Donating as a company',
  'benefit.donor.firstName': 'First name',
  'benefit.donor.lastName': 'Last name',
  'benefit.donor.companyName': 'Company name',
  'benefit.donor.taxCode': 'Tax code (codice fiscale)',
  'benefit.donor.taxCodeHint': 'Required for residents of Italy.',
  'benefit.donor.companyTaxCode': 'Tax code',
  'benefit.donor.vat': 'VAT number',
  'benefit.donor.address': 'Address',
  'benefit.donor.postal': 'Postcode',
  'benefit.donor.city': 'City',
  'benefit.donor.region': 'Province or state',
  'benefit.donor.country': 'Country of residence',
  'benefit.donor.listed': 'Add me to the public list of supporters',
  'benefit.donor.displayName': 'Name to appear as',
  'benefit.donor.displayNameHint': 'Leave it empty to appear with your first and last name.',
  'benefit.donor.mapped': 'Show our business on the festival map',
  'benefit.donor.mappedHint': 'Festival visitors will find you on the map of the companies that supported the festival. We check the location before publishing it.',
  'benefit.donor.placeAddress': 'Business address',
  'benefit.donor.placeAddressHint': 'The place to visit (workshop, studio, office), if different from the address above.',
  'benefit.donor.website': 'Website (optional)',
  'benefit.donor.error': 'Please check the receipt details: {fields}.',

  // Refusals — on the product page, the cart, or checkout (R4)
  'benefit.error.invalid': 'Please enter an amount, for example 25 or 25.50.',
  'benefit.error.precision': 'That amount has too many decimal places.',
  'benefit.error.belowMinimum': 'The minimum donation for {name} is {price}.',
  'benefit.error.method': 'Donations can be paid by card only.',
  'benefit.error.levelSeveral': 'One campaign level per donation, please: each level is its own voucher.',
  'benefit.error.levelCompanyOnly': 'This level is for companies: tick “Donating as a company” and fill in its details.',
  'benefit.error.levelPersonOnly': 'This level is for individuals; companies have their own levels.',
  'benefit.error.aboveMaximum': 'The largest donation we can accept online for {name} is {price}. Please contact us for more.',

  // Receipts (R11/R12/R15). Generic wording only; anything with legal weight is
  // the issuer's own text, configured in Admin → Receipts.
  'benefit.receipt.title.donation': 'Donation receipt',
  'benefit.receipt.title.shipping': 'Shipping cost receipt',
  'benefit.receipt.title.refund_note': 'Refund note',
  'benefit.receipt.date': 'Date',
  'benefit.receipt.number': 'Receipt no.',
  'benefit.receipt.noteNumber': 'Note no.',
  'benefit.receipt.order': 'Reference',
  'benefit.receipt.amount': 'Amount',
  'benefit.receipt.amountWords': 'In words',
  'benefit.receipt.from': 'From',
  'benefit.receipt.to': 'To',
  'benefit.receipt.taxCode': 'Tax code',
  'benefit.receipt.vat': 'VAT number',
  'benefit.receipt.annex': 'Annex – Gifts of gratitude, free of charge',
  'benefit.receipt.annexQuantity': 'Qty',
  'benefit.receipt.replaces': 'This document cancels and replaces receipt {label}.',
  'benefit.receipt.cancels': 'This note cancels receipt {label}.',
  'benefit.receipt.signature': 'Signature of the legal representative and stamp',
  'benefit.receipt.method.stripe': 'electronic payment via Stripe (card, PayPal or SEPA Direct Debit)',
  'benefit.receipt.method.demo': 'test payment (demo — not a real payment)',
  'benefit.receipt.method.bank_transfer': 'bank transfer',
  'benefit.receipt.method.cheque': 'cheque',
  'benefit.receipt.method.pos': 'card payment at a terminal',
  'benefit.receipt.method.paypal': 'payment via PayPal',
  'benefit.receipt.method.other': 'electronic payment',
  'benefit.receipt.placeholder.donation.person':
    '{issuer} confirms that it received from {donor} a donation of {amount} ({amount_words}) on {date}, paid by {payment_method}.\n\n[Placeholder text: set the final wording in Admin › Receipts.]',
  'benefit.receipt.placeholder.donation.company':
    '{issuer} confirms that it received from {donor} a donation of {amount} ({amount_words}) on {date}, paid by {payment_method}.\n\n[Placeholder text: set the final wording in Admin › Receipts.]',
  'benefit.receipt.placeholder.shipping':
    '{issuer} confirms that it received from {donor} {amount} ({amount_words}) on {date} as reimbursement of the shipping cost for donation {order}, charged at cost.\n\n[Placeholder text: set the final wording in Admin › Receipts.]',
  'benefit.receipt.placeholder.refund_note':
    '{issuer} returned {amount} ({amount_words}) to {donor} on {date}.\n\n[Placeholder text: set the final wording in Admin › Receipts.]',
  'benefit.receipt.heading': 'Receipts',
  'benefit.receipt.download': '{title} {label} (PDF)',
  'benefit.receipt.pending': 'Your receipt is being prepared and will appear here shortly.',
  'benefit.voucher.heading': 'Your voucher',
  'benefit.voucher.intro': 'Level {level}. Show this code at the festival to collect our thank-you.',
  'benefit.voucher.code': 'Voucher code',
  'benefit.voucher.gives': 'How we say thank you',
  'benefit.voucher.givesCompany': 'How we say thank you',
  'benefit.voucher.delivered': 'collected',
  'benefit.voucher.voided': 'This voucher is no longer valid: the donation was refunded.',
  'benefit.voucher.imageAlt': 'The donor pins',
  'benefit.voucher.emailSubject': 'Your voucher from {store}',
  'benefit.voucher.recoveredIntro': 'Thank you for donating before our campaign opened: your donation reaches one of its levels, so this voucher is yours too.',
} satisfies Record<`benefit.${string}`, Message>;
