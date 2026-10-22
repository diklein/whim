import { CopyButton } from "./copy-button";
import { Input } from "./ui/input";
import { GeneratedTokenField } from "./generated-token";
import { REPO } from "@/lib/repo";

/**
 * Setup on a deployed viewer: the plugin does the project side; this page hands over the two things only the
 * deployment knows, its ingest URL and its token. `token` is Whim's token, or null when it has none yet; then the
 * browser generates one and keeps it until it is added to the deployment's environment.
 */
export function SetupSteps({ origin, token, tokenMasked = false, whimDir }: { origin: string; token: string | null; tokenMasked?: boolean; whimDir: string | null }) {
  const endpoint = `${origin}/api/ingest`;
  const code = (t: string) => <code className="rounded-sm bg-muted px-1 font-mono text-[0.8em]">{t}</code>;
  const field = (value: string, label: string) => (
    <div className="flex flex-wrap items-center gap-2 pt-1">
      <Input readOnly value={value} name="whim-token" autoComplete="off" spellCheck={false} aria-label={label} className="min-w-48 flex-1 bg-white font-mono text-xs" />
      <CopyButton text={value} label={`Copy ${label.toLowerCase()}`} announce="Copied" size="default" variant="green">Copy</CopyButton>
    </div>
  );
  const install = `claude plugin marketplace add ${REPO.replace("https://github.com/", "")} && claude plugin install whim@whim`;
  const steps: { id: string; title: string; body: React.ReactNode }[] = [
    {
      id: "plugin",
      title: "Install the plugin and track the project",
      body: (
        <>
          <p>In a terminal, once. Then open Claude Code in the project and run {code("/whim init")}: it writes {code("whim.config.json")} and starts capturing.</p>
          {field(install, "Plugin install commands")}
        </>
      ),
    },
    {
      id: "endpoint",
      title: "Point the project at this deployment",
      body: (
        <>
          <p>In the project&apos;s {code("whim.config.json")}, set {code("endpoint")} to this URL. Without it captures go to a viewer on localhost.</p>
          {field(endpoint, "Ingest URL")}
        </>
      ),
    },
    {
      id: "token",
      title: "Give the project the token",
      body: token ? (
        tokenMasked ? (
          <p>Whim is deployed without a login, so the token is not printed here. It is the {code("WHIM_TOKEN")} value in this deployment&apos;s environment variables ({code(token)}). Put the same value in the project&apos;s {code(".env.local")} as {code("WHIM_TOKEN")}. Set {code("WHIM_SHOW_TOKEN=1")} to print it once the deployment is protected.</p>
        ) : (
          <>
            <p>Add this line to the project&apos;s {code(".env.local")}. The hook sends it as a bearer token with every capture.</p>
            {field(`WHIM_TOKEN=${token}`, "Token line")}
          </>
        )
      ) : (
        <>
          <p>
            This deployment has no token yet. Add this line to {whimDir ? code(`${whimDir}/.env.local`) : <>its environment variables</>}, {whimDir ? <>restart {code("pnpm dev")}</> : "redeploy"}, and put the same line in the project&apos;s {code(".env.local")}.
          </p>
          <GeneratedTokenField as="line" label="Token line" />
        </>
      ),
    },
    {
      id: "wait",
      title: "Send a prompt in your project",
      body: <p>Ask Claude for any design change. When ready, this page will take you to the result.</p>,
    },
  ];
  return (
    <div className="flex flex-col gap-14" data-whim="whim-setup-steps">
      {steps.map((step, i) => (
        <section key={step.id} aria-labelledby={`setup-${step.id}`} className="flex flex-col gap-2">
          <h2 id={`setup-${step.id}`} className="text-orange-600">Step {i + 1}</h2>
          <h3 className="-mb-1">{step.title}</h3>
          {step.body}
        </section>
      ))}
    </div>
  );
}
