<?php

declare(strict_types=1);

namespace App\Modules\Ai\Application;

/** Which sentence a topic's answer needs. The sentence itself is written where the answer is worded. */
enum AskNotice
{
    /** Rows follow. */
    case Found;

    /** Nothing matches. Said also when an item isn't known, to a person who may not see items. */
    case NothingMatches;

    /** No supplier has the name or code that was typed. Only for a person who may see suppliers. */
    case NoSupplierMatches;

    /** No customer has the name or code that was typed. Only for a person who may see customers. */
    case NoCustomerMatches;

    /** No item has the name or code that was typed. Only for a person who may see items. */
    case NoItemMatches;

    /** The person lacks a permission this topic needs. The sentence names the kind of record, never the words typed. */
    case NotAllowed;

    /** The model gave a name that isn't in the question, or none where one is needed, so the person is asked to type it. */
    case NameNotInQuestion;

    /** Ask has no lookup for this. */
    case NotCovered;

    /** Nothing was looked up, or more than two things were. */
    case OneOrTwoAtATime;

    /** The model's request made no sense. */
    case NotUnderstood;
}
