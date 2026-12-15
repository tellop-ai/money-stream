//! Money streams: test XLM that moves second by second, under rules nobody can change.
//!
//! A sender opens a stream to a receiver with a total and a length in seconds.
//! The total moves into this contract at once. From that second it unlocks
//! evenly, and the receiver takes what has unlocked whenever they like. The
//! sender may stop a stream: what has unlocked by then stays for the receiver,
//! and the rest returns to the sender.
//!
//! Nobody else can move a stream's test XLM. The contract has no owner, no
//! pause and no upgrade, and it pays only what a stream itself holds.
//!
//! Each stream has a number, and each wallet has two short lists of numbers:
//! the streams it sent and the streams it receives. Only a wallet's own opens
//! add to its sent list, so nobody else can push a stream out of it. A list is
//! only a way to find streams: a stream that left a full list keeps its test
//! XLM and still works by its number. A take and a stop never touch a list.
//!
//! Amounts are whole numbers of the test money's smallest unit (10,000,000 of
//! them make one test XLM). Times are the network's own clock, in seconds.
#![no_std]

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, token, Address, Env, Vec};

#[cfg(test)]
mod test;

/// One day of ledgers, at five seconds each.
const DAY_IN_LEDGERS: u32 = 17_280;
/// How long a record stays alive after a change to it: 120 days, longer than the longest stream.
const KEEP_ALIVE: u32 = 120 * DAY_IN_LEDGERS;
/// A change tops that lifetime up once a day of it has passed.
const KEEP_ALIVE_BELOW: u32 = KEEP_ALIVE - DAY_IN_LEDGERS;

/// The longest stream: 90 days, in seconds. The shortest is one second.
pub const LONGEST_SECONDS: u64 = 90 * 24 * 60 * 60;
/// How many stream numbers each of a wallet's two lists keeps: 20 it sent and 20 it receives.
pub const MOST_LISTED: u32 = 20;

/// Every refusal this contract makes, numbered from 900 so that none reads as
/// the test money's (1 to 15) or OpenZeppelin's (100 and up).
#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    /// A stream's total must be above zero.
    TotalNotPositive = 900,
    /// A stream lasts at least one second and at most 90 days.
    LengthOutOfRange = 901,
    /// The receiver is the sender's own wallet.
    ReceiverIsSender = 902,
    /// The sender has less test XLM than the stream's total.
    NotEnoughTestMoney = 903,
    /// No stream has this number.
    NoSuchStream = 904,
    /// Nothing has unlocked since the receiver's last take.
    NothingReady = 905,
    /// The stream was stopped before.
    AlreadyStopped = 906,
    /// The stream's whole length has passed, so all of it is the receiver's.
    StreamIsOver = 907,
}

/// One stream, as the contract keeps it and as a page reads it.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Stream {
    /// The stream's number: the first stream is 1.
    pub number: u32,
    /// The wallet that opened the stream and paid its total.
    pub sender: Address,
    /// The wallet that takes what unlocks.
    pub receiver: Address,
    /// All the test XLM the sender put in.
    pub total: i128,
    /// The second the stream was opened.
    pub started: u64,
    /// The stream's length in seconds, counted from `started`.
    pub seconds: u64,
    /// What the receiver has taken so far.
    pub taken: i128,
    /// Whether the sender stopped the stream.
    pub stopped: bool,
    /// What returned to the sender at the stop; zero while the stream runs.
    pub returned: i128,
}

/// A wallet's two lists of streams, with the network's clock at the reading.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WalletStreams {
    /// The network's time now, in seconds: a page sets its live counter by it.
    pub now: u64,
    /// The listed streams this wallet sent, oldest first: at most `MOST_LISTED`.
    pub sent: Vec<Stream>,
    /// The listed streams this wallet receives, oldest first: at most `MOST_LISTED`.
    pub received: Vec<Stream>,
}

// Each key carries the app's own word, so none is one of OpenZeppelin's.
#[contracttype]
#[derive(Clone)]
enum DataKey {
    /// The test money's contract, given when this contract is published.
    StreamMoney,
    /// How many streams have been opened; the newest stream's number.
    StreamCount,
    /// One stream, by its number.
    Stream(u32),
    /// The numbers of the streams one wallet sent: at most `MOST_LISTED`. Only that wallet's own opens add to it.
    StreamsSentBy(Address),
    /// The numbers of the streams one wallet receives: at most `MOST_LISTED`. Any sender's open adds to it.
    StreamsReceivedBy(Address),
}

#[contract]
pub struct MoneyStream;

#[contractimpl]
impl MoneyStream {
    /// Runs once, when the contract is published: stores the test money's contract, the one publish value.
    pub fn __constructor(e: &Env, money_contract: Address) {
        e.storage()
            .instance()
            .set(&DataKey::StreamMoney, &money_contract);
        keep_contract_alive(e);
    }

    /// The sender only, signing this call: opens a stream of `total` to `receiver` that unlocks evenly over `seconds`, moves the total into this contract and answers the stream's number.
    pub fn open(
        e: &Env,
        sender: Address,
        receiver: Address,
        total: i128,
        seconds: u64,
    ) -> Result<u32, Error> {
        sender.require_auth();
        if total <= 0 {
            return Err(Error::TotalNotPositive);
        }
        if seconds == 0 || seconds > LONGEST_SECONDS {
            return Err(Error::LengthOutOfRange);
        }
        if receiver == sender {
            return Err(Error::ReceiverIsSender);
        }
        let money = test_money(e);
        if money.balance(&sender) < total {
            return Err(Error::NotEnoughTestMoney);
        }
        let number = Self::stream_count(e) + 1;
        let now = e.ledger().timestamp();
        let stream = Stream {
            number,
            sender: sender.clone(),
            receiver: receiver.clone(),
            total,
            started: now,
            seconds,
            taken: 0,
            stopped: false,
            returned: 0,
        };
        save_stream(e, &stream);
        e.storage().instance().set(&DataKey::StreamCount, &number);
        // A full list lets go of a stream its wallet can do nothing more with, before one it can still act on.
        add_to_list(e, &DataKey::StreamsSentBy(sender.clone()), number, |listed| {
            cannot_be_stopped(listed, now)
        });
        add_to_list(
            e,
            &DataKey::StreamsReceivedBy(receiver.clone()),
            number,
            holds_nothing_more,
        );
        keep_contract_alive(e);
        money.transfer(&sender, &e.current_contract_address(), &total);
        Ok(number)
    }

    /// The stream's receiver only, signing this call: takes everything that has unlocked and was not taken yet, and answers that amount.
    pub fn take(e: &Env, number: u32) -> Result<i128, Error> {
        let mut stream = Self::stream(e, number)?;
        stream.receiver.require_auth();
        let ready = unlocked(&stream, e.ledger().timestamp()) - stream.taken;
        if ready <= 0 {
            return Err(Error::NothingReady);
        }
        stream.taken += ready;
        save_stream(e, &stream);
        keep_contract_alive(e);
        test_money(e).transfer(&e.current_contract_address(), &stream.receiver, &ready);
        Ok(ready)
    }

    /// The stream's sender only, signing this call: stops the stream, leaves what has unlocked for the receiver, returns the rest to the sender and answers the returned amount.
    pub fn stop(e: &Env, number: u32) -> Result<i128, Error> {
        let mut stream = Self::stream(e, number)?;
        stream.sender.require_auth();
        if stream.stopped {
            return Err(Error::AlreadyStopped);
        }
        let now = e.ledger().timestamp();
        if seconds_passed(&stream, now) == stream.seconds {
            return Err(Error::StreamIsOver);
        }
        let back = stream.total - unlocked(&stream, now);
        stream.stopped = true;
        stream.returned = back;
        save_stream(e, &stream);
        keep_contract_alive(e);
        test_money(e).transfer(&e.current_contract_address(), &stream.sender, &back);
        Ok(back)
    }

    /// Anyone: the stream with this number.
    pub fn stream(e: &Env, number: u32) -> Result<Stream, Error> {
        e.storage()
            .persistent()
            .get(&DataKey::Stream(number))
            .ok_or(Error::NoSuchStream)
    }

    /// Anyone: a wallet's two lists, at most 20 streams it sent and at most 20 it receives, each oldest first, with the network's time now.
    pub fn streams_of(e: &Env, wallet: Address) -> WalletStreams {
        WalletStreams {
            now: e.ledger().timestamp(),
            sent: listed_streams(e, &DataKey::StreamsSentBy(wallet.clone())),
            received: listed_streams(e, &DataKey::StreamsReceivedBy(wallet)),
        }
    }

    /// Anyone: how many streams have been opened in all, which is also the newest stream's number.
    pub fn stream_count(e: &Env) -> u32 {
        e.storage()
            .instance()
            .get(&DataKey::StreamCount)
            .unwrap_or(0)
    }
}

/// How many of the stream's seconds have passed by `now`: never more than its length.
fn seconds_passed(stream: &Stream, now: u64) -> u64 {
    now.saturating_sub(stream.started).min(stream.seconds)
}

/// How much of the stream is the receiver's by `now`, taken or not: total × seconds passed ÷ length, rounded down.
/// A stopped stream unlocks nothing more: the receiver's part is the total less what returned to the sender.
fn unlocked(stream: &Stream, now: u64) -> i128 {
    if stream.stopped {
        return stream.total - stream.returned;
    }
    let passed = seconds_passed(stream, now) as i128;
    let length = stream.seconds as i128;
    // The same sum in two parts, whole lengths first, so that no total is too large to multiply.
    (stream.total / length) * passed + (stream.total % length) * passed / length
}

/// The test money's contract, as a client that moves and counts it.
fn test_money(e: &Env) -> token::TokenClient<'_> {
    let money_contract: Address = e.storage().instance().get(&DataKey::StreamMoney).unwrap();
    token::TokenClient::new(e, &money_contract)
}

/// Writes a stream's record and keeps it alive for 120 days more.
fn save_stream(e: &Env, stream: &Stream) {
    let key = DataKey::Stream(stream.number);
    e.storage().persistent().set(&key, stream);
    e.storage()
        .persistent()
        .extend_ttl(&key, KEEP_ALIVE_BELOW, KEEP_ALIVE);
}

/// Whether a stream's sender can do nothing more with it: only a stream that still runs can be stopped.
fn cannot_be_stopped(stream: &Stream, now: u64) -> bool {
    stream.stopped || seconds_passed(stream, now) == stream.seconds
}

/// Whether a stream's receiver can do nothing more with it: it holds no test XLM, now or later.
fn holds_nothing_more(stream: &Stream) -> bool {
    stream.taken + stream.returned == stream.total
}

/// The stream numbers in one of a wallet's two lists, oldest first.
fn listed_numbers(e: &Env, list: &DataKey) -> Vec<u32> {
    e.storage().persistent().get(list).unwrap_or(Vec::new(e))
}

/// The streams in one of a wallet's two lists, oldest first.
fn listed_streams(e: &Env, list: &DataKey) -> Vec<Stream> {
    let mut streams = Vec::new(e);
    for number in listed_numbers(e, list).iter() {
        if let Ok(stream) = MoneyStream::stream(e, number) {
            streams.push_back(stream);
        }
    }
    streams
}

/// Adds a stream's number to one of a wallet's two lists. A full list first lets one number go: its oldest
/// stream that is `done` for this wallet, or its oldest of all when the wallet can still act on every one.
/// A stream that left a list is not changed: it still pays and stops by its number.
fn add_to_list(e: &Env, list: &DataKey, number: u32, done: impl Fn(&Stream) -> bool) {
    let mut numbers = listed_numbers(e, list);
    if numbers.len() >= MOST_LISTED {
        let first_done = numbers
            .iter()
            .position(|listed| MoneyStream::stream(e, listed).map_or(true, |stream| done(&stream)));
        numbers.remove(first_done.unwrap_or(0) as u32);
    }
    numbers.push_back(number);
    e.storage().persistent().set(list, &numbers);
    e.storage()
        .persistent()
        .extend_ttl(list, KEEP_ALIVE_BELOW, KEEP_ALIVE);
}

/// Keeps the contract's own record (the test money's contract and the count) alive for 120 days more.
fn keep_contract_alive(e: &Env) {
    e.storage()
        .instance()
        .extend_ttl(KEEP_ALIVE_BELOW, KEEP_ALIVE);
}
