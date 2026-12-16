@extends('layouts.master')

@section('page-header', 'Message Board')

@section('content')
    <div class="row">

        <div class="col-sm-12 col-md-9">
            <div class="card card-primary">
                <div class="card-header">
                    <span class="card-title"><i class="ra ra-wooden-sign"></i> Message Board: Create Thread</span>
                    <div class="float-end">
                        <a href="{{ route('message-board') }}"><i class="fa fa-chevron-left"></i><i class="fa fa-chevron-left"></i></a>
                    </div>
                </div>
                <form action="{{ route('message-board.create') }}" method="post" role="form">
                    @csrf
                    <div class="card-body">
                        @include('pages.message-board._form', ['categories' => $categories, 'selectedCategory' => $selectedCategory, 'user' => $user])
                    </div>
                    <div class="card-footer">
                        <button type="submit" class="btn btn-primary">Create Thread</button>
                        <p class="form-text float-end">
                            You are posting as <b>{{ $user->display_name }}</b>.
                        </p>
                    </div>
                </form>
            </div>
        </div>

        <div class="col-sm-12 col-md-3">
            <div class="card">
                <div class="card-header">
                    <span class="card-title">Information</span>
                </div>
                <div class="card-body">
                    <p>The message board is where you can communicate with other players. All registered users can view and post here.</p>
                    @include('partials.forum-rules')
                </div>
            </div>
        </div>

    </div>
@endsection
