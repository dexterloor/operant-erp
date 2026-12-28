<?php

declare(strict_types=1);

namespace App\Tests\Support;

/**
 * Two calls for the same lookup: when they are the halves of one question, and when they are two questions. One table for the
 * product (`AskInterpreter`) and for the trial (`Tools::joined()` in `bin/ai-eval.php`), which write the rule down separately.
 * Every question is made up here, and none comes from the trial's files.
 */
final class AskJoinCases
{
    /** None of these is allowed in the middle of a question. Each may start a second part, or leave something out. */
    private const REFUSED = [
        'and', 'also', 'plus', 'then', 'or', 'but', 'as', 'besides', 'while', 'too', 'both', 'versus', 'vs', 'with', 'other', 'others', 'instead', 'only', 'rest', 'than',
        'not', 'no', 'never', 'none', 'nothing', 'except', 'without', 'excluding', 'apart', 'unlike',
        'isnt', 'arent', 'wasnt', 'hasnt', 'havent', 'doesnt', 'dont', 'wont', 'cant', 'isn\'t', 'aren\'t', 'didn\'t', 'won\'t',
        'aside', 'regardless', 'hiding', 'compared', 'including', 'especially', 'again', 'later', 'meanwhile', 'else', 'another', 'if', 'whats', 'what', 'is', 'show', 'everyone',
        'please', 'today', 'now', 'currently', 'this week', 'at the moment', 'we have', 'we', 'the', 'our', 'us', 'orders', 'coming', 'to send',
    ];

    /** One row for each word and each order that is allowed, so that one missing from either copy of the rule is noticed. */
    private const ALLOWED = [
        '%s late orders from northwind' => ['show', 'show me', 'give me', 'tell me', 'list', 'find', 'can you show me', 'could you show', 'is there', 'are there', 'was there', 'were there', 'do we have', 'have we', 'have we got',
            'any', 'all', 'the', 'our', 'which', 'what', 'how many', 'hi', 'hello', 'hey', 'please', 'ok', 'okay', 'thanks', 'thanks,', 'hi  any '],
        'any late %s from northwind' => ['order', 'orders', 'purchase orders', 'sales orders', 'purchases', 'delivery', 'deliveries', 'shipment', 'shipments', 'item', 'items', 'goods', 'line', 'lines'],
        'any %s orders from northwind' => ['late', 'overdue', 'delayed', 'expected', 'incoming', 'outstanding', 'open', 'pending'],
        'any %s from northwind' => ['late', 'still late', 'due', 'due today', 'due this week', 'expected today', 'expected this week', 'coming', 'still coming', 'arriving', 'on the way', 'left', 'still left', 'to ship', 'to send', 'to come', 'left to ship', 'still to send'],
        'anything late %s northwind' => ['from', 'for', 'to'],
        'anything late from northwind %s' => ['today', 'now', 'currently', 'this week', 'at the moment', 'please', 'today please'],
        '%s orders late from northwind' => ['is', 'are', 'was', 'were', 'are any', 'are all', 'are the', 'are our'],
        '%s late from northwind' => ['what\'s', 'whats', 'what is', 'what are', 'what was', 'what were', 'what do we have', 'what have we', 'what have we got', 'which are', 'how many are', 'is anything', 'is everything', 'everything'],
        '%s late for northwind' => ['any', 'anything', 'what is', 'whats', 'which are', 'how many are'],
        '%s' => ['late from northwind', 'any northwind orders', 'any late northwind orders', 'any northwind late orders', 'any northwind orders late', 'any orders late from northwind', 'any orders from northwind late',
            'anything from northwind late', 'are any northwind orders late', 'are any orders from northwind late', 'whats late from northwind orders', 'what is late from northwind orders', 'which orders from northwind are late', 'what northwind orders are late', 'how many northwind orders do we have'],
    ];

    /** @return iterable<string, array{bool, string, list<array{name: string, arguments: array<string, mixed>|false|null}>}> whether they are joined, the question, the calls */
    public static function all(): iterable
    {
        $buy = static fn (string ...$arguments): array => ['name' => 'purchases_on_the_way', 'arguments' => $arguments];
        $sell = static fn (string ...$arguments): array => ['name' => 'sales_to_ship', 'arguments' => $arguments];
        $late = $buy(due: 'late');
        $rhine = $buy(supplier: 'Rhine');
        $northwind = $buy(supplier: 'northwind');

        $joined = [
            ['anything overdue from northwind?', $late, $northwind],
            ['anything overdue from northwind?', $late, $buy(due: 'any', supplier: 'northwind')],
            ['hi, anything overdue from northwind?', $late, $northwind],
            ['Which Northwind orders are late?', $late, $northwind],
            ["What\u{2019}s late from Rhine\u{2019}s orders?", $late, $rhine],
            ['any late brackets?', $late, $buy(item: 'brackets')],
            ['are gadgets still coming from rhine?', $buy(item: 'gadgets'), $rhine],
            ['rhine sprockets from rhine', $buy(item: 'rhine sprockets'), $rhine],
            ['any widgets left to send for alder hardware?', $sell(item: 'widgets'), $sell(customer: 'alder hardware')],
            ['anything late from Nuts and Bolts', $late, $buy(supplier: 'Nuts and Bolts')],
            ['is there anything late from rhine', $late, $rhine],
            ['Do we have any late orders from Rhine?', $late, $rhine],
            ['can you show me all late orders from rhine', $late, $rhine],
            ['how many late orders do we have from rhine', $late, $rhine],
            ['any late widgets from rhine', $buy(due: 'late', item: 'widgets'), $rhine],
            ['anything due this week from rhine', $buy(due: 'next_7_days'), $rhine],
            ['any late  orders from rhine', $late, $rhine],
            ['anything overdue from Acme Inc.?', $late, $buy(supplier: 'Acme Inc.')],
        ];
        $apart = [
            ['What is late, and what is coming from Rhine?', $late, $rhine],
            ['What\'s late, what\'s coming from Rhine?', $late, $rhine],
            ['Late orders, what\'s coming from Rhine?', $late, $rhine],
            ['late orders, orders from rhine', $late, $rhine],
            ['late orders orders from rhine', $late, $rhine],
            ['late order orders from rhine', $late, $rhine],
            ['late orders what is coming from rhine', $late, $rhine],
            ['What is late - what is coming from Rhine?', $late, $rhine],
            ['What is late as well as what is coming from Rhine?', $late, $rhine],
            ["late orders\nfrom rhine", $late, $rhine],
            ['anything late, brackets from rhine', $late, $buy(item: 'brackets', supplier: 'rhine')],
            ['widgets to ship, orders for alder', $sell(item: 'widgets'), $sell(customer: 'alder')],
            ['Rhine orders, how many are late?', $rhine, $buy(supplier: 'Rhine', due: 'late')],
            ['anything late from rhine', $late, $buy(due: 'late', supplier: 'rhine')],
            ['anything on the way from rhine', $buy(), $rhine],
            ['anything on the way from rhine', $buy(due: 'any'), $rhine],
            ['anything to reorder from rhine', ['name' => 'items_to_reorder', 'arguments' => null], ['name' => 'items_to_reorder', 'arguments' => ['supplier' => 'rhine']]],
            ['Anything late that isn\'t from Northwind?', $late, $northwind],
            ["Anything late that isn\u{2019}t from Northwind?", $late, $northwind],
            ['What is late apart from Northwind?', $late, $northwind],
            ['¿Qué está atrasado y qué viene de Rhine?', $late, $rhine],
            ['Was ist verspätet und was kommt von Rhine?', $late, $rhine],
            ['O que chega tarde e o que vem do Rhine', $late, $rhine],
            ['anything späť from rhine', $late, $rhine],
            ['late from us from rhine', $late, $rhine],
            ['late from rhine from rhine', $late, $rhine],
            ['any late rhine orders from rhine', $late, $rhine],
            ['any widgets or brackets from rhine', $buy(item: 'widgets'), $buy(item: 'brackets')],
            ['any widgets brackets', $buy(item: 'widgets'), $buy(item: 'brackets')],
            ['late rhine orders', $late, $rhine],
            ['anything overdue from northwind?', $late, $buy(supplier: 'Invented Ltd')],
            ['any late brackets', $late, $buy(item: 'brackets', supplier: 'Invented Ltd')],
            ['anything overdue from northwind?', $late, ['name' => 'purchases_on_the_way', 'arguments' => false]],
            ['anything overdue from northwind?', $northwind, $buy(due: 'late', workspace: 'other')],
            ['anything overdue from northwind?', $northwind, $buy(due: 'soon')],
            ['anything overdue from northwind?', $late, $northwind, $buy(item: 'overdue')],
            ['anything overdue from northwind?', $late, ['name' => 'items_to_reorder', 'arguments' => ['supplier' => 'northwind']]],
            ['Anything overdue? Northwind?', $late, $northwind],
            ['anything overdue... northwind', $late, $northwind],
            // A word that isn't a name.
            ['anything overdue from northwind?', $late, $buy(item: 'anything', supplier: 'northwind')],
            ['everything overdue from northwind?', $late, $buy(item: 'everything', supplier: 'northwind')],
            ['any late orders from northwind', $late, $buy(item: 'orders')],
            ['any late orders from northwind', $late, $buy(item: 'orders', supplier: 'northwind')],
            ['any late orders from northwind', $late, $buy(item: 'orders ', supplier: 'northwind')],
            ['any late from northwind', $northwind, $buy(item: 'late')],
            // Two questions without a sign or a joining word between them.
            ['what is late orders from rhine', $late, $rhine],
            ['whats late rhine deliveries', $late, $rhine],
            ['how many from rhine late orders', $rhine, $late],
            ['any gadgets orders from rhine', $buy(item: 'gadgets'), $rhine],
            ['show rhine any late orders', $rhine, $late],
            ['how many are late is rhine', $late, $rhine],
            ['whats late widgets from rhine', $late, $buy(item: 'widgets', supplier: 'rhine')],
            ['how many are late widgets from rhine', $late, $buy(item: 'widgets', supplier: 'rhine')],
            ['whats late widgets', $late, $buy(item: 'widgets')],
            ['what is late we have widgets', $late, $buy(item: 'widgets')],
            ['any late please orders from rhine', $late, $rhine],
            ['any late today deliveries from rhine', $late, $rhine],
            ['any late we have orders from rhine', $late, $rhine],
            ['any late the orders from rhine', $late, $rhine],
            ['any late on order from rhine', $late, $rhine],
            ['whats coming from rhine widgets', $rhine, $buy(item: 'widgets')],
            ['anything late orders from rhine', $late, $rhine],
            ['everything late orders from rhine', $late, $rhine],
            ['anything late to send from rhine', $late, $rhine],
            ['anything late to ship from rhine', $late, $rhine],
            ['anything late to come from rhine', $late, $rhine],
            ['show rhine anything late', $rhine, $late],
            ['how many from rhine anything late', $rhine, $late],
            ['late orders deliveries from rhine', $late, $rhine],
            ['late orders coming from rhine', $late, $rhine],
            ['late orders anything from rhine', $late, $rhine],
            ['late orders whats coming from rhine', $late, $rhine],
            ['whats late any from rhine', $late, $rhine],
            ['whats late is rhine sending from china', $late, $rhine],
            ['what is late is rhine sending from china', $late, $rhine],
            ['anything late are gadgets coming', $late, $buy(item: 'gadgets')],
            ['anything late show orders from rhine', $late, $rhine],
            ['show me rhine is anything late', $rhine, $late],
            ['anything late there\'s orders from rhine', $late, $rhine],
        ];
        foreach ([[true, $joined], [false, $apart]] as [$isJoined, $rows]) {
            foreach ($rows as $row) {
                $question = array_shift($row);
                yield $question.' '.json_encode(array_column($row, 'arguments')).$row[1]['name'] => [$isJoined, $question, $row];
            }
        }
        foreach (self::REFUSED as $word) {
            yield 'the word '.$word => [false, 'anything overdue '.$word.' from northwind', [$late, $northwind]];
        }
        foreach (self::ALLOWED as $question => $words) {
            foreach ($words as $word) {
                yield \sprintf($question, '<'.$word.'>') => [true, \sprintf($question, $word), [$late, $northwind]];
            }
        }
    }
}
