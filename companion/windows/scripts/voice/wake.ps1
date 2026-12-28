param([string] $ProbeWave, [switch] $StopOnly)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$available = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
$recognizer = $available | Where-Object { $_.Culture.TwoLetterISOLanguageName -eq 'es' } | Select-Object -First 1
if (-not $recognizer) {
    $recognizer = $available | Where-Object { $_.Culture.TwoLetterISOLanguageName -eq 'en' } | Select-Object -First 1
}
if (-not $recognizer) { exit 2 }
$engine = [System.Speech.Recognition.SpeechRecognitionEngine]::new($recognizer)
try {
    $grammar = [System.Speech.Recognition.GrammarBuilder]::new()
    $grammar.Culture = $recognizer.Culture
    $phrases = [System.Speech.Recognition.Choices]::new([string[]]@('Novo', 'nuevo', 'novio', 'Nova', 'November', 'Hello'))
    # While speaking, recognize cancellation only. This path cannot produce commands.
    if ($StopOnly) {
        $phrases = [System.Speech.Recognition.Choices]::new([string[]]@('Novo para', 'Novo silencio', 'Novo cancela'))
    }
    $grammar.Append($phrases)
    $engine.LoadGrammar([System.Speech.Recognition.Grammar]::new($grammar))
    if ($ProbeWave) { $engine.SetInputToWaveFile($ProbeWave) }
    else { $engine.SetInputToDefaultAudioDevice() }
    # Keep the recognizer warm across distractors, within the native watchdog.
    $clock = [Diagnostics.Stopwatch]::StartNew()
    do {
        $remaining = 20000 - $clock.ElapsedMilliseconds
        if ($remaining -lt 100) { break }
        $result = $engine.Recognize([TimeSpan]::FromMilliseconds($remaining))
        if ($ProbeWave -and $result) {
            [Console]::Error.WriteLine(('recognized={0} confidence={1:F3}' -f $result.Text, $result.Confidence))
        }
        $matched = if ($StopOnly) { $result.Text -in @('Novo para', 'Novo silencio', 'Novo cancela') } else { $result.Text -ieq 'Novo' }
        if ($result -and $matched -and $result.Confidence -ge 0.915) {
            [Console]::Write('novo')
            break
        }
        if (-not $result) { break }
    } while (-not $ProbeWave)
} finally {
    $engine.Dispose()
}
