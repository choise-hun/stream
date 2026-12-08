package com.streamdeckstyle

import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.Paths
import kotlin.io.path.extension
import kotlin.io.path.invariantSeparatorsPathString
import kotlin.io.path.readText
import kotlin.test.Test
import kotlin.test.fail

class ArchitectureGuardrailTest {

    private val mainKotlinDir: Path = Paths.get("src/main/kotlin")

    private fun allKotlinFiles(): List<Path> {
        if (!Files.exists(mainKotlinDir)) return emptyList()
        return Files.walk(mainKotlinDir).use { stream ->
            stream.filter { Files.isRegularFile(it) && it.extension == "kt" }.toList()
        }
    }

    @Test
    fun `Exposed newSuspendedTransaction에 디스패처를 직접 인자로 전달하지 않는다`() {
        val forbiddenRegex = Regex("""newSuspendedTransaction\s*\(\s*Dispatchers\.""")
        val violations = mutableListOf<String>()

        for (file in allKotlinFiles()) {
            val content = file.readText()
            forbiddenRegex.findAll(content).forEach { match ->
                val line = content.take(match.range.first).count { it == '\n' } + 1
                violations.add("${file.invariantSeparatorsPathString}:$line -> withContext(Dispatchers.IO) { newSuspendedTransaction(db = db) { ... } } 패턴을 사용하세요.")
            }
        }

        if (violations.isNotEmpty()) {
            fail("잘못된 newSuspendedTransaction 디스패처 전달 감지:\n" + violations.joinToString("\n"))
        }
    }

    @Test
    fun `코루틴 내에서 HttpClient의 블로킹 send 호출을 금지한다`() {
        val forbiddenRegex = Regex("""\bhttpClient\s*\.\s*send\s*\(""")
        val violations = mutableListOf<String>()

        for (file in allKotlinFiles()) {
            val content = file.readText()
            forbiddenRegex.findAll(content).forEach { match ->
                val line = content.take(match.range.first).count { it == '\n' } + 1
                violations.add("${file.invariantSeparatorsPathString}:$line -> 블로킹 send() 대신 sendAsync(...).await()를 사용하세요.")
            }
        }

        if (violations.isNotEmpty()) {
            fail("HttpClient 블로킹 send() 호출 감지:\n" + violations.joinToString("\n"))
        }
    }

    // 프로젝트 불변식: 서버 코드에 나오면 안 되는 식별자(다른 앱 데이터 폴백, 운영 비밀 문자열 등).
    // TODO(프로젝트): CLAUDE.md "프로젝트 불변식"에 맞춰 채운다. 비어 있으면 이 검사는 아무것도 막지 않는다.
    private val forbiddenIdentifiers: List<String> = listOf()

    @Test
    fun `프로젝트 불변식의 금지 식별자를 서버 코드에서 참조하지 않는다`() {
        val violations = mutableListOf<String>()
        for (file in allKotlinFiles()) {
            val content = file.readText()
            forbiddenIdentifiers.filter { content.contains(it) }.forEach {
                violations.add("${file.invariantSeparatorsPathString} -> 금지 식별자 '$it' (CLAUDE.md 프로젝트 불변식)")
            }
        }
        if (violations.isNotEmpty()) {
            fail("금지 식별자 참조 감지:\n" + violations.joinToString("\n"))
        }
    }
}
