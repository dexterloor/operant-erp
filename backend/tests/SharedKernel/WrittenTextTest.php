<?php

declare(strict_types=1);

namespace App\Tests\SharedKernel;

use App\SharedKernel\Display\WrittenText;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Test;
use PHPUnit\Framework\TestCase;

/** What counts as an empty text, and what is cut off around one ({@see WrittenText}). No kernel, no database. */
final class WrittenTextTest extends TestCase
{
    /** @return iterable<string, array{string, string}> */
    public static function texts(): iterable
    {
        yield 'spaces and line breaks around it' => ["  \r\n\tLate\n ", 'Late'];
        yield 'what is inside stays' => ["One\r\n\tTwo  three", "One\r\n\tTwo  three"];
        yield 'wide and non-breaking spaces around it' => ["\u{3000}\u{A0}Late\u{2003}", 'Late'];
        yield 'a mark that sets the direction stays' => ["\u{200F}Late", "\u{200F}Late"];
        yield 'a symbol alone is a text' => ["\u{1F44D}", "\u{1F44D}"];
        yield 'nothing' => ['', ''];
        yield 'white space of every kind' => [" \t\n\u{B}\f\r\u{85}\u{A0}\u{1680}\u{2000}\u{200A}\u{2028}\u{2029}\u{202F}\u{205F}\u{3000}", ''];
        yield 'only characters without a shape' => ["\u{200B}\u{200D} \u{2060}\u{FEFF}\u{202E}\u{AD}", ''];
        yield 'only a Hangul filler' => ["\u{3164}", ''];
        yield 'only blank braille cells' => ["\u{2800}\u{2800}", ''];
        yield 'only a Hangul lead filler' => ["\u{115F}", ''];
        yield 'only a grapheme joiner' => ["\u{34F}", ''];
        yield 'only a variation selector' => ["\u{FE0F}", ''];
        yield 'only a Mongolian variation selector' => ["\u{180B}", ''];
        yield 'a symbol with a variation selector is a text' => ["\u{2764}\u{FE0F}", "\u{2764}\u{FE0F}"];
        yield 'an accent on its letter is a text' => ["e\u{301}", "e\u{301}"];
        yield 'white-space controls and NUL at the ends are cut off' => ["\0\fLate\u{B}\u{85}", 'Late'];
        yield 'a refused character inside stays' => ["La\fte", "La\fte"];
        yield 'a character that is refused is not an empty text' => ["\u{7}", "\u{7}"];
    }

    #[Test]
    #[DataProvider('texts')]
    public function theSpaceAroundATextIsCutOffAndATextNobodyCanSeeIsEmpty(string $text, string $kept): void
    {
        self::assertSame($kept, WrittenText::trimmed($text));
    }

    /** A request may carry a megabyte of spaces. *Mutation:* a pattern that starts again at every space. */
    #[Test]
    public function aLongRunOfSpacesIsReadOnce(): void
    {
        $start = hrtime(true);
        self::assertSame('', WrittenText::trimmed(str_repeat(' ', 1_000_000)));
        self::assertSame(1_000_002, \strlen(WrittenText::trimmed('a'.str_repeat(' ', 1_000_000).'b')));
        self::assertLessThan(5.0, (hrtime(true) - $start) / 1e9);
    }
}
