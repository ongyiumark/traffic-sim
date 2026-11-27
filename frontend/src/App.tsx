import { TrafficSimulator } from './components/TrafficSimulator'

function App() {
  const apiBaseUrl = import.meta.env.VITE_API_BASE_URL ?? "http://localhost:3000";
  return (
    <TrafficSimulator apiBaseUrl={apiBaseUrl} />
  )
}

export default App
