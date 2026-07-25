import type { WizardStep } from "@/lib/wizardState";

const labels = ["Kdo", "Co", "Kdy", "Potvrzení"];

export function ProgressIndicator({ step }: { step: WizardStep }) {
  return (
    <nav aria-label="Průběh rezervace" className="wizard-progress">
      <ol>
        {labels.map((label, index) => {
          const number = (index + 1) as WizardStep;
          return (
            <li
              key={label}
              aria-current={number === step ? "step" : undefined}
              data-active={number <= step}
            >
              <span>{number}</span>
              {label}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

