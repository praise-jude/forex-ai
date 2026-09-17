# MT5 bridge setup runbook

Follow this once per terminal instance -- once for the DEMO account (validation, do this
first), and again later, as a completely separate instance, for LIVE (only after DEMO
validation fully passes -- see the plan). Never point one terminal/bridge process at
both accounts.

## 1. Provision the VPS

A Windows VPS, e.g. Contabo Windows VPS M or Vultr Windows Server (~2 vCPU / 4GB RAM is
enough to start). RDP into it once it's ready.

## 2. Install MetaTrader 5

1. Download the MT5 terminal installer from Deriv's own download page (the one linked
   from your Deriv account -- it's pre-configured for Deriv's servers) and install it.
2. Open the terminal, log in with:
   - Login: (the MT5 login number for this account)
   - Password: (the MT5 trading password)
   - Server: `Deriv-Demo` for the demo account, `DerivSVG-Server` for the live account
3. In the terminal: **Tools -> Options -> Expert Advisors** -> check *"Allow algorithmic
   trading"*. Without this, `order_send` calls will be rejected even with everything
   else correct.
4. Leave the terminal running and logged in. It must stay open (can be minimized) for
   the bridge below to work at all -- the `MetaTrader5` Python package talks to it over
   local IPC, not a network connection.

## 3. Install Python

Download Python 3.12 from python.org (not the Microsoft Store version) and install it,
checking "Add python.exe to PATH" during setup.

## 4. Install the bridge

1. Copy this `mt5-bridge/` folder onto the VPS (zip it and transfer over RDP, or `git
   clone` the forex-ai repo there).
2. Open a terminal in that folder and run:
   ```
   pip install -r requirements.txt
   ```
3. Set the required environment variables (PowerShell, current session -- see step 6 for
   making these permanent):
   ```
   $env:MT5_LOGIN = "6306568"          # or the live login, for the live instance
   $env:MT5_PASSWORD = "..."           # the MT5 trading password for this account
   $env:MT5_SERVER = "Deriv-Demo"      # or "DerivSVG-Server" for live
   $env:MT5_BRIDGE_SECRET = "..."      # generate a long random string -- this is the
                                        # shared secret Railway will also be given
   $env:PORT = "8000"
   ```
4. Run it directly first, to confirm it works before wiring it into a service:
   ```
   python -m uvicorn main:app --host 0.0.0.0 --port 8000
   ```
5. From another window (or your own machine, once the tunnel in step 7 is up), confirm:
   ```
   curl http://localhost:8000/health
   ```
   should return `{"connected":true,"login":...,"server":"Deriv-Demo","lastError":null}`.
   If `connected` is `false`, check `lastError` -- it will name the actual MT5 error
   (wrong password, algo trading not enabled, terminal not running, etc.).

## 5. Try a few real calls (with your bearer secret)

```
curl -H "Authorization: Bearer <MT5_BRIDGE_SECRET>" http://localhost:8000/account
curl -H "Authorization: Bearer <MT5_BRIDGE_SECRET>" http://localhost:8000/positions
curl -H "Authorization: Bearer <MT5_BRIDGE_SECRET>" "http://localhost:8000/candles?symbol=GBPUSD&timeframe=15m&count=5"
```
Compare the account balance/equity and any open positions against what the MT5 terminal
itself shows -- they must match exactly.

## 6. Make it a real Windows service (NSSM)

Running the bridge in a terminal window dies when you log out of RDP. Install it as a
service instead:

1. Download NSSM (nssm.cc), extract it, open an admin PowerShell in that folder.
2. ```
   .\nssm.exe install ForexAI-MT5-Bridge
   ```
   In the dialog: Path = full path to `python.exe`, Arguments = `-m uvicorn main:app
   --host 0.0.0.0 --port 8000`, Startup directory = the `mt5-bridge` folder.
3. In the NSSM dialog's **Environment** tab, add each `MT5_*`/`PORT` variable from step 3
   (this makes them permanent for the service, replacing the temporary `$env:` versions).
4. ```
   .\nssm.exe start ForexAI-MT5-Bridge
   ```
5. Also add a scheduled task (Task Scheduler -> Create Task, trigger "At startup") that
   runs the MT5 terminal executable with `/portable` if using a portable install, so the
   terminal itself also survives a VPS reboot without you needing to RDP in and open it
   manually.

## 7. Expose it over HTTPS (Cloudflare Tunnel)

Railway's Next.js app needs to reach this bridge over the internet, without you managing
a public IP/firewall/certificate by hand:

1. Install `cloudflared` on the VPS (from Cloudflare's docs).
2. ```
   cloudflared tunnel login
   cloudflared tunnel create forex-ai-mt5-bridge-demo
   cloudflared tunnel route dns forex-ai-mt5-bridge-demo mt5-bridge-demo.yourdomain.com
   ```
   (Use a different tunnel name/hostname for the later live instance, e.g.
   `mt5-bridge-live.yourdomain.com`.)
3. Create `config.yml` pointing that hostname at `http://localhost:8000`, then:
   ```
   cloudflared tunnel run forex-ai-mt5-bridge-demo
   ```
4. Install `cloudflared` as a service too (`cloudflared service install`) so the tunnel
   also survives a reboot.
5. Confirm from your own machine (not the VPS):
   ```
   curl https://mt5-bridge-demo.yourdomain.com/health
   ```

If you don't already own a domain to use for step 7, say so -- there are alternatives
(a Cloudflare-provided `*.trycloudflare.com` quick tunnel for initial testing, though
those URLs are temporary and not meant for the long-running production setup).

## 8. Hand these values back

Once `/health` and the authenticated calls above all work correctly over HTTPS, send me:
- The public URL (e.g. `https://mt5-bridge-demo.yourdomain.com`)
- Confirmation the bearer secret is set and working

I'll wire these into Railway as `MT5_BRIDGE_DEMO_URL` / `MT5_BRIDGE_DEMO_SECRET` (and
later `MT5_BRIDGE_URL`/`MT5_BRIDGE_SECRET` for live) as part of the Next.js integration
phase.
