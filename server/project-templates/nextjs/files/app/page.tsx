import AskServer from './AskServer';

// Change these first: the three cards below the headline.
const steps = [
  { file: 'app/page.tsx', text: 'This page. Edit the headline and save.' },
  { file: 'app/globals.css', text: 'Colours, type and spacing.' },
  { file: 'app/api/hello/route.ts', text: 'The answer your server sends back.' },
];

export default function Home() {
  return (
    <main>
      <title>{{title}}</title>
      <h1>{{title}}</h1>

      <ol>
        {steps.map((step) => (
          <li key={step.file}>
            <code>{step.file}</code>
            <p>{step.text}</p>
          </li>
        ))}
      </ol>

      <AskServer />
    </main>
  );
}
