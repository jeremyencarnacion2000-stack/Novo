param([string] $ProbeWave, [switch] $StopOnly, [switch] $WithPhrase, [switch] $CheckOnly, [ValidateSet('es','en')] [string] $Language = 'es')
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Speech
$available = [System.Speech.Recognition.SpeechRecognitionEngine]::InstalledRecognizers()
$recognizer = $available | Where-Object { $_.Culture.TwoLetterISOLanguageName -eq $Language } | Select-Object -First 1
if (-not $recognizer) {
    $recognizer = $available | Where-Object { $_.Culture.TwoLetterISOLanguageName -in @('es','en') } | Select-Object -First 1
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
    # Keep the standalone grammar when the installed language does not match
    # the user's speech language. Do not rely on English dictation to cut a
    # Spanish command (or vice versa).
    $combined = $false
    if (($WithPhrase -or $CheckOnly) -and !$StopOnly -and $recognizer.Culture.TwoLetterISOLanguageName -eq $Language) {
        try {
            $request = [System.Speech.Recognition.GrammarBuilder]::new()
            $request.Culture = $recognizer.Culture
            $request.Append('Novo')
            $request.AppendDictation()
            $long = [System.Speech.Recognition.Grammar]::new($request)
            $long.Name = 'novo-request'
            $engine.LoadGrammar($long)
            # "Novo" is both a full wake and the prefix of a request.
            # Avoid releasing the device between those two parts when a
            # speaker pauses briefly. Keep ordinary utterances responsive.
            $engine.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(1250)
            $engine.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(650)
            $combined = $true
        } catch {
            if ($long) { try { $engine.UnloadGrammar($long) } catch {} }
            $combined = $false
        }
    }
    if ($CheckOnly) {
        if ($combined) { [Console]::Write('phrase') } else { [Console]::Write('wake') }
        return
    }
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
        if ($result -and $combined -and $result.Grammar.Name -eq 'novo-request' -and $result.Words.Count -ge 2 -and
            $result.Words[0].Text -ieq 'Novo' -and $result.Words[0].Confidence -ge 0.915) {
            # The recognized text is never sent to Novo. Whisper validates the whole audio again.
            $stream = [System.IO.MemoryStream]::new()
            try {
                if ($result.Audio -and $result.Audio.Duration.TotalSeconds -le 20) {
                    $result.Audio.WriteToWaveStream($stream)
                    if ($stream.Length -ge 44 -and $stream.Length -le 1924096) {
                        $out = [Console]::OpenStandardOutput()
                        $stream.Position = 0
                        $stream.CopyTo($out)
                        $out.Flush()
                        break
                    }
                }
            } finally { $stream.Dispose() }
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
