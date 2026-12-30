-- The apps people pay each other with, and a card that was charged outside the app.
ALTER TYPE "PaidWith" ADD VALUE 'VENMO' AFTER 'ZELLE';
ALTER TYPE "PaidWith" ADD VALUE 'PAYPAL' AFTER 'BANK_TRANSFER';
ALTER TYPE "PaidWith" ADD VALUE 'CASH_APP' AFTER 'PAYPAL';
ALTER TYPE "PaidWith" ADD VALUE 'CARD' AFTER 'CASH_APP';
