/* This Source Code Form is subject to the terms of the Mozilla Public
 * License, v. 2.0. If a copy of the MPL was not distributed with this
 * file, You can obtain one at https://mozilla.org/MPL/2.0/. */

"use client";

import { useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { GripVertical, KeyRound, Plug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Checkbox, Input } from "@/components/ui/input";
import Notice from "@/components/ui/notice";
import { useToast } from "@/components/ui/toast";
import { Toggle } from "@/components/ui/toggle";
import {
  saveNewAccounts,
  saveSignInOptions,
  saveTwoFactorPolicy,
  type ConfigurationResult,
} from "@/lib/admin/configuration-actions";
import {
  DEFAULT_AUTH_SETTINGS,
  PASSWORD_METHOD,
  signInChangeProblem,
  type AuthSettings,
  type NewAccountMode,
  type SignInAccess,
} from "@/lib/auth/settings";
import { useListReorder } from "@/lib/dnd/use-list-reorder";
import { cn } from "@/lib/utils";

export interface AuthenticationOptionView {
  id: string;
  label: string;
  kind: "password" | "oauth";
  icon: string | null;
  enabled: boolean;
  /** Why a connector's option can't work right now. */
  problem: "connector-off" | "needs-setup" | null;
}

export interface AuthenticationView {
  options: AuthenticationOptionView[];
  admins: SignInAccess[];
  newAccounts: AuthSettings["newAccounts"];
  twoFactor: AuthSettings["twoFactor"];
  /** The second factors people can set up, by name. */
  twoFactorMethods: string[];
  /** Whether the admin looking at the page has a second factor set up. */
  selfEnrolled: boolean;
}

/**
 * Admin > Configuration > Authentication.
 *
 * The switches are drawn from the same rule the server action enforces
 * (`signInChangeProblem`): a switch that would leave no option on, or no
 * admin able to sign in, is disabled with the reason beside it, before
 * anyone clicks. The server checks again, against what's stored then.
 */
export default function AuthenticationSettings({ view }: { view: AuthenticationView }) {
  return (
    <div className="space-y-6 md:max-w-3xl">
      <h2 className="text-lg font-semibold text-foreground">Authentication</h2>
      <SignInOptionsCard view={view} />
      <NewAccountsCard view={view} />
      <TwoFactorCard view={view} />
    </div>
  );
}

function useSave() {
  const router = useRouter();
  const { show } = useToast();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  function save(run: () => Promise<ConfigurationResult>, success: string, onFail?: () => void) {
    setError(null);
    start(async () => {
      const result = await run();
      if (result.ok) {
        show("success", success);
        router.refresh();
      } else {
        setError(result.error);
        onFail?.();
      }
    });
  }
  return { save, pending, error };
}

// ── Sign In Options ─────────────────────────────────────────────────────────

function SignInOptionsCard({ view }: { view: AuthenticationView }) {
  const { save, pending, error } = useSave();
  const [options, setOptions] = useState(view.options);
  const [seen, setSeen] = useState(view.options);
  // The page re-renders with what was saved: take it as the new starting point.
  if (seen !== view.options) {
    setSeen(view.options);
    setOptions(view.options);
  }

  const usable = useMemo(
    () => new Set(options.filter((o) => o.kind === "oauth" && o.problem === null).map((o) => o.id)),
    [options],
  );
  const settingsWith = (list: AuthenticationOptionView[]): AuthSettings => ({
    ...DEFAULT_AUTH_SETTINGS,
    methods: list.map((o) => ({ id: o.id, enabled: o.enabled })),
  });

  function commit(next: AuthenticationOptionView[], message: string) {
    const before = options;
    setOptions(next);
    save(
      () => saveSignInOptions(next.map((o) => ({ id: o.id, enabled: o.enabled }))),
      message,
      () => setOptions(before),
    );
  }

  const { getItemProps, dragIndex, dragOverIndex } = useListReorder({
    items: options,
    onReorder: (next) => commit(next, "Sign-in order saved."),
  });

  const offered = options.filter((o) => o.enabled && (o.kind === "password" || o.problem === null));

  return (
    <Card>
      <CardHeader
        title="Sign In Options"
        description="The ways people can sign in, in the order the sign-in page shows them. Drag to reorder. At least one has to stay on, and at least one administrator has to be able to use what's on."
      />
      <CardBody className="space-y-3">
        {error && <Notice tone="danger">{error}</Notice>}
        <ul className="space-y-2" aria-label="Sign-in options, in order">
          {options.map((option, index) => {
            const next = options.map((o) => (o.id === option.id ? { ...o, enabled: !o.enabled } : o));
            const problem = signInChangeProblem(settingsWith(next), usable, view.admins);
            const blocked = option.enabled && problem !== null;
            const cannotWork = option.kind === "oauth" && option.problem !== null;
            return (
              <li
                key={option.id}
                {...getItemProps(index)}
                className={cn(
                  "rounded-md border border-border p-3 transition-colors",
                  dragIndex === index && "opacity-50",
                  dragOverIndex === index && dragIndex !== index && "border-primary",
                )}
              >
                <div className="flex items-center gap-3">
                  <GripVertical className="h-4 w-4 shrink-0 cursor-grab text-muted-foreground" aria-hidden />
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border text-muted-foreground">
                    {option.icon ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={option.icon} alt="" className="h-5 w-5" />
                    ) : option.kind === "password" ? (
                      <KeyRound className="h-4 w-4" aria-hidden />
                    ) : (
                      <Plug className="h-4 w-4" aria-hidden />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium text-foreground">
                      {option.kind === "password" ? "Username and password" : option.label}
                    </span>
                    <OptionStatus option={option} admins={view.admins} />
                  </span>
                  <Toggle
                    checked={option.enabled}
                    onCheckedChange={(on) =>
                      commit(next, on ? `${labelOf(option)} turned on.` : `${labelOf(option)} turned off.`)
                    }
                    label={`Sign in with ${labelOf(option)}`}
                    disabled={blocked || (!option.enabled && cannotWork)}
                    busy={pending}
                    title={
                      blocked
                        ? problem!
                        : !option.enabled && cannotWork
                          ? "Set this connector up on Connectors first."
                          : undefined
                    }
                    onText="On"
                    offText="Off"
                  />
                </div>
                {blocked && <p className="mt-2 pl-[4.75rem] text-xs text-muted-foreground">{problem}</p>}
              </li>
            );
          })}
        </ul>
        {offered.length === 0 && (
          <Notice tone="warning" title="Password sign-in is back on for now">
            Every option that&apos;s switched on has stopped working, so the sign-in page offers username and
            password until one works again.
          </Notice>
        )}
        <p className="text-xs text-muted-foreground">
          More ways to sign in come from connectors that offer sign-in, such as GitHub or Google. Install one from{" "}
          <Link href="/admin/connectors" className="text-primary underline-offset-2 hover:underline">
            Connectors
          </Link>{" "}
          and set it up there; it then appears here, switched off.
        </p>
      </CardBody>
    </Card>
  );
}

function labelOf(option: AuthenticationOptionView): string {
  return option.kind === "password" ? "username and password" : option.label;
}

function OptionStatus({ option, admins }: { option: AuthenticationOptionView; admins: SignInAccess[] }) {
  if (option.problem === "needs-setup") {
    return (
      <span className="block text-xs text-muted-foreground">
        Needs its client ID and secret.{" "}
        <Link
          href={`/admin/connectors?connector=${encodeURIComponent(option.id)}`}
          className="text-primary underline-offset-2 hover:underline"
        >
          Set it up on Connectors
        </Link>
      </span>
    );
  }
  if (option.problem === "connector-off") {
    return (
      <span className="block text-xs text-muted-foreground">
        Its connector is switched off.{" "}
        <Link
          href={`/admin/connectors?connector=${encodeURIComponent(option.id)}`}
          className="text-primary underline-offset-2 hover:underline"
        >
          Switch it on on Connectors
        </Link>
      </span>
    );
  }
  const count =
    option.id === PASSWORD_METHOD
      ? admins.filter((a) => a.hasPassword).length
      : admins.filter((a) => a.providers.includes(option.id)).length;
  const what =
    option.id === PASSWORD_METHOD
      ? `${count} ${count === 1 ? "administrator has" : "administrators have"} a password`
      : `${count} ${count === 1 ? "administrator has" : "administrators have"} linked ${option.label}`;
  return <span className="block text-xs text-muted-foreground">{what}</span>;
}

// ── New accounts ────────────────────────────────────────────────────────────

const MODES: { mode: NewAccountMode; label: string; hint: string }[] = [
  {
    mode: "existing",
    label: "Only people who already have an account",
    hint: "Someone signing in with a provider for the first time reaches the account with the same verified email. Nobody gets a new account this way.",
  },
  {
    mode: "anyone",
    label: "Anyone who signs in with a provider",
    hint: "A first sign-in with no matching account creates one, without admin rights.",
  },
  {
    mode: "domains",
    label: "Only people with an email at these domains",
    hint: "New accounts only for verified emails at the domains you list. Existing accounts still sign in.",
  },
];

function NewAccountsCard({ view }: { view: AuthenticationView }) {
  const { save, pending, error } = useSave();
  const [mode, setMode] = useState<NewAccountMode>(view.newAccounts.mode);
  const [domains, setDomains] = useState(view.newAccounts.domains.join(", "));
  const dirty = mode !== view.newAccounts.mode || (mode === "domains" && domains !== view.newAccounts.domains.join(", "));

  return (
    <Card>
      <CardHeader
        title="New accounts"
        description="Who can get an account by signing in with a provider such as GitHub or Google. Administrators can always add people on Users."
      />
      <CardBody className="space-y-4">
        {error && <Notice tone="danger">{error}</Notice>}
        <fieldset className="space-y-3">
          <legend className="sr-only">Who can get an account</legend>
          {MODES.map((m) => (
            <label key={m.mode} className="flex cursor-pointer items-start gap-2.5 text-sm text-foreground">
              <input
                type="radio"
                name="new-accounts"
                value={m.mode}
                checked={mode === m.mode}
                onChange={() => setMode(m.mode)}
                className="mt-0.5 h-4 w-4 border-border text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <span>
                {m.label}
                <span className="block text-xs text-muted-foreground">{m.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {mode === "domains" && (
          <div className="pl-6">
            <label htmlFor="new-account-domains" className="text-xs font-medium text-muted-foreground">
              Domains, separated by commas
            </label>
            <Input
              id="new-account-domains"
              value={domains}
              onChange={(e) => setDomains(e.target.value)}
              placeholder="acme.com, acme.co.uk"
              className="mt-1"
            />
          </div>
        )}
        <div className="flex justify-end">
          <Button
            variant="primary"
            size="sm"
            disabled={!dirty}
            busy={pending}
            busyLabel="Saving…"
            onClick={() => save(() => saveNewAccounts(mode, domains), "New-account setting saved.")}
          >
            Save
          </Button>
        </div>
      </CardBody>
    </Card>
  );
}

// ── Two-factor ──────────────────────────────────────────────────────────────

function TwoFactorCard({ view }: { view: AuthenticationView }) {
  const { save, pending, error } = useSave();
  const [policy, setPolicy] = useState(view.twoFactor);
  const [seen, setSeen] = useState(view.twoFactor);
  if (seen !== view.twoFactor) {
    setSeen(view.twoFactor);
    setPolicy(view.twoFactor);
  }

  function set(next: AuthSettings["twoFactor"]) {
    const before = policy;
    setPolicy(next);
    save(
      () => saveTwoFactorPolicy(next.requireForUsers, next.requireForAdmins),
      "Two-factor setting saved.",
      () => setPolicy(before),
    );
  }

  return (
    <Card>
      <CardHeader
        title="Two-factor authentication"
        description="Ask for a code from an authenticator app after someone signs in with a password. Signing in with a provider uses that provider's own security instead."
      />
      <CardBody className="space-y-4">
        {error && <Notice tone="danger">{error}</Notice>}
        <fieldset className="space-y-3" disabled={pending}>
          <legend className="text-sm font-medium text-foreground">Require it for</legend>
          <Checkbox
            label="Users"
            hint="Everyone who isn't an administrator."
            checked={policy.requireForUsers}
            onChange={(e) => set({ ...policy, requireForUsers: e.target.checked })}
          />
          <Checkbox
            label="Administrators"
            checked={policy.requireForAdmins}
            onChange={(e) => set({ ...policy, requireForAdmins: e.target.checked })}
          />
        </fieldset>
        <p className="text-xs text-muted-foreground">
          Someone it&apos;s required of who hasn&apos;t set it up is asked to, the next time they sign in with a
          password. Anyone can turn it on for themselves on their Account page. Methods:{" "}
          {view.twoFactorMethods.join(", ") || "none"}.
        </p>
        {policy.requireForAdmins && !view.selfEnrolled && (
          <Notice tone="info">
            You haven&apos;t set up two-factor authentication. You&apos;ll be asked to the next time you sign in with
            a password, or set it up now on your{" "}
            <Link href="/account" className="text-primary underline-offset-2 hover:underline">
              Account page
            </Link>
            .
          </Notice>
        )}
      </CardBody>
    </Card>
  );
}
