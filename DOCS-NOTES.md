# Notes from reading Daya's docs

Small things I noticed while building this from docs.daya.co and the published API file
(`/api-reference/openapi.json`), as of December 2026. None of this comes from probing Daya's
systems. It's only what the public docs say. Shared in case it's useful.

1. **Sandbox signup.** The Quick Start says to sign up at dashboard.daya.co and generate sandbox
   keys yourself. The dashboard asks for a work email and sends new users to "Talk to us", so it
   doesn't seem to be fully self-serve.

2. **Temporary NGN account amounts: kobo or naira?** `amount` on a temporary NGN virtual account
   is an integer, but the Funding Accounts page doesn't say what unit it's in. For money, that's
   worth spelling out.

3. **Chain lists don't match.** The settlement chain options in the API file are APTOS, BASE, BSC,
   CELO, ETHEREUM, POLYGON, SOLANA and TRON. The Supported Chains page also lists SUI, TEMPO and
   OPTIMISM, and doesn't list CELO. That may be on purpose (deposit chains and settlement chains
   can differ), but it's not explained.

4. **Rate response types.** The Get Rates page types `rate` as a number and includes
   `inverse_rate`, `fee_bps`, `min_deposit_ngn` and `created_at`. In the API file, `rate` is a
   string and those four fields aren't there.

5. **API file format.** The Business API file is Swagger 2.0 with no operation IDs, so code
   generators give methods auto-made names. Also, `llms.txt` only points to API files for Coins and
   Stocks, while the Response Formats page links the Business one, so it's easy to miss.

6. **Webhook replays.** The signature covers only the body, with no signed timestamp header, so a
   copied delivery passes the check if it's sent again. Signing a timestamp too, or telling
   integrators to ignore event IDs they've already seen, would close that. This SDK does the
   second one.

7. **Header spelling (minor).** The API key header appears as `X-Api-Key`, `X-API-Key` and
   `X-API-KEY` on different pages. HTTP doesn't care about case, but one spelling would read
   cleaner.
